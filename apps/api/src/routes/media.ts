import { visibleLesson } from '../lib/lessons.js';
import { enrollmentActive } from '../lib/enrollment.js';
import express, { Router, type Request } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncRoute, fail } from '../lib/http.js';
import { requireAuth, requirePlatform } from '../middleware/auth.js';
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CopyObjectCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListPartsCommand, PutObjectCommand, UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { b2Storage, mediaKey, objectMissing, readUploadTicket, signUploadTicket, stagingKey, type B2Storage } from '../lib/b2-storage.js';

const router = Router();
const storage = () => resolve(process.env.LOCAL_STORAGE_PATH || '.local-storage');
const pptMime = 'application/vnd.ms-powerpoint';
const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const metaSchema = z.object({ courseId: z.string().uuid(), mime: z.enum(['application/pdf', 'video/mp4', 'video/webm', 'image/png', 'image/jpeg', pptMime, pptxMime]) });
function validSignature(data: Buffer, mime: string) {
  if (mime === pptMime) return data.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (mime === pptxMime) return data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && data.includes('ppt/presentation.xml');
  if (mime === 'application/pdf') return data.subarray(0, 5).toString() === '%PDF-';
  if (mime === 'video/mp4') return data.subarray(4, 8).toString() === 'ftyp';
  if (mime === 'video/webm') return data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === 'image/png') return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === 'image/jpeg') return data.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  return false;
}
const maxVideoBytes = 500 * 1024 * 1024;
const isVideo = (mime: string) => mime === 'video/mp4' || mime === 'video/webm';
const partBytes = 16 * 1024 * 1024;
const uploadLifetime = 2 * 60 * 60;
const apiOrigin = () => (process.env.API_ORIGIN || (process.env.NODE_ENV === 'production' && process.env.WEB_ORIGIN) || 'http://localhost:4000').replace(/\/$/, '');
const courseIdSchema = z.string().uuid();
const uploadInput = z.object({ mime: metaSchema.shape.mime, bytes: z.number().int().positive() }).strict();
const ticketInput = z.object({ ticket: z.string().min(1).max(4096) }).strict();

function contentDisposition(mime: string) {
  const extension = mime === pptMime ? 'ppt' : mime === pptxMime ? 'pptx' : mime === 'application/pdf' ? 'pdf' : null;
  return extension ? `attachment; filename="course-resource.${extension}"` : 'inline';
}

async function authorizeRead(req: Request, courseId: string, url: string, allowPublicPreview = false) {
  const course = await prisma.course.findFirst({ where: { id: courseId, tenantId: null },
    select: { status: true, thumbnailUrl: true, lessons: {
      where: { ...visibleLesson, OR: [{ contentUrl: url }, { resources: { some: { url } } }] }, select: { isPreview: true },
    } } });
  if (!course) fail(404, 'FILE_NOT_FOUND', 'File not found.');
  if (req.auth?.platformRole === 'SUPER_ADMIN' && !req.auth.tenantId) return;
  if (allowPublicPreview && course.status === 'PUBLISHED' && course.lessons.some(lesson => lesson.isPreview)) return;
  if (course.lessons.length && req.auth && !req.auth.tenantId) {
    const enrollment = await prisma.directEnrollment.findUnique({ where: { userId_courseId: { userId: req.auth.userId, courseId } } });
    if (enrollmentActive(enrollment)) return;
  }
  if (course.status === 'PUBLISHED' && course.thumbnailUrl === url) return 'thumbnail';
  fail(403, 'ACCESS_REQUIRED', 'Active course access is required.');
}

async function requireAcademyCourse(courseId: string) {
  if (!await prisma.course.findFirst({ where: { id: courseId, tenantId: null }, select: { id: true } })) {
    fail(404, 'COURSE_NOT_FOUND', 'Course not found.');
  }
}

async function headObject(storage: B2Storage, key: string) {
  try {
    return await storage.client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: key }));
  } catch (error) {
    if (!objectMissing(error)) throw error;
  }
}

async function readObjectRange(storage: B2Storage, key: string, versionId: string, start: number, end: number) {
  const result = await storage.client.send(new GetObjectCommand({
    Bucket: storage.bucket, Key: key, VersionId: versionId, Range: `bytes=${start}-${end}`,
  }));
  const limit = end - start + 1;
  const body = result.Body as (AsyncIterable<Buffer> & { destroy(): void }) | undefined;
  if (!body || result.ContentLength !== limit) {
    body?.destroy();
    fail(503, 'STORAGE_RANGE_FAILED', 'Storage did not return the expected file range.');
  }
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of body) {
    received += chunk.length;
    if (received > limit) {
      body.destroy();
      fail(503, 'STORAGE_RANGE_FAILED', 'Storage exceeded the requested file range.');
    }
    chunks.push(chunk);
  }
  if (received !== limit) fail(503, 'STORAGE_RANGE_FAILED', 'Storage returned an incomplete file range.');
  return Buffer.concat(chunks, received);
}

router.post('/courses/:courseId/uploads', requireAuth, requirePlatform, asyncRoute(async (req, res) => {
  const storage = b2Storage();
  if (!storage) {
    res.json({ data: { mode: 'local' } });
    return;
  }
  const courseId = courseIdSchema.parse(req.params.courseId);
  const { mime, bytes } = uploadInput.parse(req.body);
  if (bytes > (isVideo(mime) ? maxVideoBytes : 50 * 1024 * 1024)) {
    fail(413, 'FILE_TOO_LARGE', isVideo(mime) ? 'Video files can be up to 500 MB.' : 'Files can be up to 50 MB.');
  }
  await requireAcademyCourse(courseId);
  const assetId = randomUUID();
  const target = { Bucket: storage.bucket, Key: stagingKey(courseId, assetId) };
  const ticket = { actor: req.auth!.userId, courseId, assetId, mime, bytes, expires: Date.now() + uploadLifetime * 1000 };
  if (isVideo(mime) && bytes > partBytes) {
    const { UploadId } = await storage.client.send(new CreateMultipartUploadCommand({ ...target, ContentType: mime }));
    if (!UploadId) fail(503, 'STORAGE_UPLOAD_FAILED', 'Storage could not start the video upload.');
    try {
      const parts = await Promise.all(Array.from({ length: Math.ceil(bytes / partBytes) }, (_, index) =>
        getSignedUrl(storage.client, new UploadPartCommand({
          ...target, UploadId, PartNumber: index + 1, ContentLength: Math.min(partBytes, bytes - index * partBytes),
        }), { expiresIn: uploadLifetime, signableHeaders: new Set(['content-length']) }),
      ));
      res.json({ data: { mode: 'multipart', partBytes, parts, ticket: signUploadTicket({ ...ticket, uploadId: UploadId }, storage.secretAccessKey) } });
    } catch (error) {
      await storage.client.send(new AbortMultipartUploadCommand({ ...target, UploadId })).catch(() => undefined);
      throw error;
    }
    return;
  }
  const url = await getSignedUrl(storage.client, new PutObjectCommand({ ...target, ContentType: mime, ContentLength: bytes }),
    { expiresIn: uploadLifetime, signableHeaders: new Set(['content-type', 'content-length']) });
  res.json({ data: { mode: 'single', url, ticket: signUploadTicket(ticket, storage.secretAccessKey) } });
}));

router.post('/courses/:courseId/uploads/complete', requireAuth, requirePlatform, asyncRoute(async (req, res) => {
  const storage = b2Storage();
  if (!storage) fail(503, 'STORAGE_UNCONFIGURED', 'Backblaze storage is unavailable.');
  const courseId = courseIdSchema.parse(req.params.courseId);
  const ticket = readUploadTicket(ticketInput.parse(req.body).ticket, storage.secretAccessKey, req.auth!.userId, courseId);
  await requireAcademyCourse(courseId);
  const key = stagingKey(courseId, ticket.assetId);
  const target = { Bucket: storage.bucket, Key: key };
  let uploaded = await headObject(storage, key);
  if (!uploaded && ticket.uploadId) {
    const multipart = { ...target, UploadId: ticket.uploadId };
    const listed = await storage.client.send(new ListPartsCommand(multipart));
    const parts = [...(listed.Parts ?? [])].sort((a, b) => (a.PartNumber ?? 0) - (b.PartNumber ?? 0));
    if (listed.IsTruncated || parts.length !== Math.ceil(ticket.bytes / partBytes) || parts.some((part, index) =>
      !part.ETag || part.PartNumber !== index + 1 || part.Size !== Math.min(partBytes, ticket.bytes - index * partBytes))) {
      fail(422, 'INCOMPLETE_UPLOAD', 'One or more video parts are missing or the wrong size.');
    }
    await storage.client.send(new CompleteMultipartUploadCommand({
      ...multipart, MultipartUpload: { Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) },
    }));
    uploaded = await headObject(storage, key);
  }
  if (!uploaded || uploaded.ContentLength !== ticket.bytes || uploaded.ContentType !== ticket.mime || !uploaded.VersionId) {
    fail(422, 'INVALID_UPLOAD', 'The uploaded file is missing or does not match the expected size and type.');
  }
  const version = uploaded.VersionId;
  const prefix = await readObjectRange(storage, key, version, 0, Math.min(ticket.bytes, 16) - 1);
  const inspected = ticket.mime === pptxMime
    ? Buffer.concat([prefix, await readObjectRange(storage, key, version, Math.max(0, ticket.bytes - 256 * 1024), ticket.bytes - 1)])
    : prefix;
  if (!validSignature(inspected, ticket.mime)) fail(422, 'INVALID_FILE', 'The contents do not match the selected file type.');
  const revision = createHash('sha256').update(version).digest('hex').slice(0, 32);
  const finalKey = mediaKey(courseId, ticket.assetId, revision);
  if (!await headObject(storage, finalKey)) {
    await storage.client.send(new CopyObjectCommand({
      Bucket: storage.bucket, Key: finalKey,
      CopySource: `${storage.bucket}/${key}?versionId=${encodeURIComponent(version)}`,
      MetadataDirective: 'REPLACE', ContentType: ticket.mime,
      ContentDisposition: contentDisposition(ticket.mime), CacheControl: 'private, no-store',
    }));
    await prisma.auditLog.create({ data: {
      actorId: req.auth!.userId, action: 'COURSE_FILE_UPLOADED', entityType: 'Course', entityId: courseId,
      metadata: { assetId: ticket.assetId, mime: ticket.mime, bytes: ticket.bytes },
    } });
  }
  res.status(201).json({ data: { url: `${apiOrigin()}/api/v1/media/b2/${courseId}/${ticket.assetId}/${revision}`, mime: ticket.mime } });
}));

router.post('/courses/:courseId/uploads/abort', requireAuth, requirePlatform, asyncRoute(async (req, res) => {
  const storage = b2Storage();
  if (!storage) fail(503, 'STORAGE_UNCONFIGURED', 'Backblaze storage is unavailable.');
  const courseId = courseIdSchema.parse(req.params.courseId);
  const ticket = readUploadTicket(ticketInput.parse(req.body).ticket, storage.secretAccessKey, req.auth!.userId, courseId);
  const target = { Bucket: storage.bucket, Key: stagingKey(courseId, ticket.assetId) };
  try {
    if (ticket.uploadId) await storage.client.send(new AbortMultipartUploadCommand({ ...target, UploadId: ticket.uploadId }));
    else await storage.client.send(new DeleteObjectCommand(target));
  } catch (error) {
    if (!objectMissing(error)) throw error;
  }
  res.sendStatus(204);
}));

router.get('/b2/:courseId/:assetId/:revision', asyncRoute(async (req, res) => {
  const storage = b2Storage();
  if (!storage) fail(404, 'FILE_NOT_FOUND', 'File not found.');
  const courseId = courseIdSchema.parse(req.params.courseId);
  const assetId = courseIdSchema.parse(req.params.assetId);
  const revision = z.string().regex(/^[a-f0-9]{32}$/).parse(req.params.revision);
  const key = mediaKey(courseId, assetId, revision);
  const access = await authorizeRead(req, courseId, `${apiOrigin()}/api/v1/media/b2/${courseId}/${assetId}/${revision}`);
  const object = await headObject(storage, key);
  if (!object?.ContentType) fail(404, 'FILE_NOT_FOUND', 'File not found.');
  if (access === 'thumbnail' && !object.ContentType.startsWith('image/')) fail(403, 'ACCESS_REQUIRED', 'Active course access is required.');
  const signed = await getSignedUrl(storage.client, new GetObjectCommand({
    Bucket: storage.bucket, Key: key, VersionId: object.VersionId, ResponseCacheControl: 'private, no-store',
  }), { expiresIn: 300 });
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.query.signed === '1') res.json({ data: { url: signed } });
  else res.redirect(302, signed);
}));

async function writeVideo(req: Request, file: FileHandle, mime: string) {
  const signatureLength = mime === 'video/mp4' ? 8 : 4;
  const signature = Buffer.alloc(signatureLength);
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    if (bytes + chunk.length > maxVideoBytes) fail(413, 'FILE_TOO_LARGE', 'Video files can be up to 500 MB.');
    if (bytes < signatureLength) {
      chunk.copy(signature, bytes, 0, signatureLength - bytes);
      if (bytes + chunk.length >= signatureLength && !validSignature(signature, mime)) {
        fail(422, 'INVALID_FILE', 'Upload a valid MP4 or WebM video.');
      }
    }
    await file.writeFile(chunk);
    bytes += chunk.length;
  }
  if (bytes < signatureLength) fail(422, 'INVALID_FILE', 'Upload a valid MP4 or WebM video.');
  return bytes;
}

router.post('/courses/:courseId', requireAuth, requirePlatform,
  (_req, _res, next) => {
    if (process.env.NODE_ENV === 'production') {
      b2Storage();
      fail(409, 'UPLOAD_SESSION_REQUIRED', 'Start a direct storage upload from the course editor.');
    }
    next();
  },
  express.raw({ type: ['application/pdf', 'image/png', 'image/jpeg', pptMime, pptxMime], limit: '50mb' }),
  asyncRoute(async (req, res) => {
    const courseId = z.string().uuid().parse(req.params.courseId);
    const course = await prisma.course.findFirst({ where: { id: courseId, tenantId: null } });
    if (!course) fail(404, 'COURSE_NOT_FOUND', 'Course not found.');
    const mime = req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() || '';
    const video = isVideo(mime);
    if (video) {
      if (Number(req.header('Content-Length')) > maxVideoBytes) fail(413, 'FILE_TOO_LARGE', 'Video files can be up to 500 MB.');
    } else if (!Buffer.isBuffer(req.body) || !validSignature(req.body, mime)) {
      fail(422, 'INVALID_FILE', 'Upload a valid PDF, PPT, PPTX, MP4, WebM, PNG or JPEG file.');
    }

    const assetId = randomUUID();
    const directory = storage();
    const assetPath = resolve(directory, `${assetId}.bin`);
    const metaPath = resolve(directory, `${assetId}.json`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = await open(assetPath, 'wx', 0o600);
    let metadataWritten = false;
    try {
      let bytes: number;
      try {
        if (video) bytes = await writeVideo(req, file, mime);
        else {
          await file.writeFile(req.body);
          bytes = req.body.length;
        }
      } finally {
        await file.close();
      }
      await writeFile(metaPath, JSON.stringify({ courseId, mime }), { mode: 0o600, flag: 'wx' });
      metadataWritten = true;
      await prisma.auditLog.create({ data: { actorId: req.auth!.userId, action: 'COURSE_FILE_UPLOADED', entityType: 'Course', entityId: courseId, metadata: { assetId, mime, bytes } } });
    } catch (error) {
      req.resume();
      await rm(assetPath, { force: true });
      if (metadataWritten) await rm(metaPath, { force: true });
      throw error;
    }
    const origin = process.env.API_ORIGIN || 'http://localhost:4000';
    res.status(201).json({ data: { url: `${origin}/api/v1/media/${assetId}`, mime } });
  }));
router.get('/:id', asyncRoute(async (req, res) => {
  const assetId = z.string().uuid().parse(req.params.id);
  let meta: z.infer<typeof metaSchema>;
  try { meta = metaSchema.parse(JSON.parse(await readFile(resolve(storage(), `${assetId}.json`), 'utf8'))); }
  catch { fail(404, 'FILE_NOT_FOUND', 'File not found.'); }
  if (process.env.NODE_ENV === 'production' && !meta.mime.startsWith('image/')) {
    fail(404, 'FILE_NOT_FOUND', 'File not found.');
  }
  const url = `${process.env.API_ORIGIN || 'http://localhost:4000'}/api/v1/media/${assetId}`;
  const access = await authorizeRead(req, meta.courseId, url, true);
  if (access === 'thumbnail' && !meta.mime.startsWith('image/')) fail(403, 'ACCESS_REQUIRED', 'Active course access is required.');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Content-Type', meta.mime);
  res.setHeader('Content-Disposition', contentDisposition(meta.mime));
  res.sendFile(resolve(storage(), `${assetId}.bin`));
}));
export default router;
