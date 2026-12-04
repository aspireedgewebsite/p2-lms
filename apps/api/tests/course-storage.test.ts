import { Readable } from 'node:stream';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { S3Client, S3ServiceException } from '@aws-sdk/client-s3';

const db = vi.hoisted(() => ({
  session: { findUnique: vi.fn(), updateMany: vi.fn() },
  course: { findFirst: vi.fn() },
  directEnrollment: { findUnique: vi.fn() },
  auditLog: { create: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
import { app } from '../src/app.js';

const courseId = '5a09ae7e-eac9-4196-a601-1ed7dcb91243';
const assetId = '0dfa579e-f4dc-42e3-8ce4-06533aa63bea';
const revision = 'a'.repeat(32);
const root = '/api/v1/media/courses/' + courseId + '/uploads';
const play = '/api/v1/media/b2/' + courseId + '/' + assetId + '/' + revision;
const cookie = 'aspireedge_session=test-session';
const csrf = 'totp:fixture-csrf';
const send = vi.spyOn(S3Client.prototype, 'send');
const account = (platformRole: 'SUPER_ADMIN' | 'USER') => ({
  userId: platformRole === 'SUPER_ADMIN' ? 'admin' : 'student', tenantId: null, csrfToken: csrf,
  expiresAt: new Date(Date.now() + 60_000),
  user: { platformRole, emailVerifiedAt: new Date(), directStudent: { status: 'ACTIVE' } },
});
const missing = () => new S3ServiceException({ name: 'NotFound', $fault: 'client', $metadata: { httpStatusCode: 404 } });
const config = {
  B2_S3_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com', B2_REGION: 'us-east-005',
  B2_BUCKET: 'fixture-private-bucket', B2_KEY_ID: 'fixture-key', B2_APPLICATION_KEY: 'fixture-secret',
};
const post = (path: string, body: object) => request(app).post(path).set('Cookie', cookie).set('X-CSRF-Token', csrf).send(body);

beforeEach(() => {
  vi.resetAllMocks();
  for (const [name, value] of Object.entries(config)) vi.stubEnv(name, value);
  db.session.findUnique.mockResolvedValue(account('SUPER_ADMIN'));
  db.course.findFirst.mockResolvedValue({ id: courseId, status: 'PUBLISHED', thumbnailUrl: null, lessons: [{ isPreview: false }] });
});
afterAll(() => {
  vi.unstubAllEnvs();
  send.mockRestore();
});

it('issues size- and content-type-bound PUTs and finalizes the exact inspected object version', async () => {
  const file = Buffer.from('%PDF-1.7 fixture');
  const plan = (await post(root, { mime: 'application/pdf', bytes: file.length }).expect(200)).body.data;
  const signed = new URL(plan.url);
  expect(signed.origin).toBe(config.B2_S3_ENDPOINT);
  expect(signed.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(expect.arrayContaining(['content-length', 'content-type']));
  send.mockResolvedValueOnce({ ContentType: 'application/pdf', ContentLength: file.length, VersionId: 'fixture-version' })
    .mockResolvedValueOnce({ ContentLength: file.length, Body: Readable.from([file]) })
    .mockRejectedValueOnce(missing())
    .mockResolvedValueOnce({});
  const uploaded = (await post(root + '/complete', { ticket: plan.ticket }).expect(201)).body.data;
  expect(uploaded.url).toContain('/api/v1/media/b2/' + courseId + '/');
  const calls = send.mock.calls.map(([command]) => command);
  expect(calls[1]?.input).toMatchObject({ Range: 'bytes=0-15', VersionId: 'fixture-version' });
  expect(calls[3]?.input).toMatchObject({
    CopySource: expect.stringContaining('?versionId=fixture-version'),
    ContentDisposition: 'attachment; filename="course-resource.pdf"',
  });
});

it('uses multipart for larger video and rejects mismatched parts before completion', async () => {
  send.mockResolvedValueOnce({ UploadId: 'fixture-upload' });
  const bytes = 16 * 1024 * 1024 + 10;
  const plan = (await post(root, { mime: 'video/mp4', bytes }).expect(200)).body.data;
  expect(plan.mode).toBe('multipart');
  expect(plan.parts).toHaveLength(2);
  expect(new URL(plan.parts[1]).searchParams.get('partNumber')).toBe('2');
  expect(new URL(plan.parts[1]).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  send.mockRejectedValueOnce(missing()).mockResolvedValueOnce({
    Parts: [{ PartNumber: 1, Size: 16 * 1024 * 1024, ETag: 'first' }, { PartNumber: 2, Size: 9, ETag: 'second' }],
  });
  await post(root + '/complete', { ticket: plan.ticket }).expect(422);
  expect(send.mock.calls.map(([command]) => command.constructor.name)).toEqual([
    'CreateMultipartUploadCommand', 'HeadObjectCommand', 'ListPartsCommand',
  ]);
});

it('completes multipart with storage-reported ETags and inspects only a small video range', async () => {
  send.mockResolvedValueOnce({ UploadId: 'fixture-upload' });
  const bytes = 500 * 1024 * 1024;
  const plan = (await post(root, { mime: 'video/mp4', bytes }).expect(200)).body.data;
  expect(plan.parts).toHaveLength(32);
  const parts = Array.from({ length: plan.parts.length }, (_, index) => ({
    PartNumber: index + 1, Size: Math.min(plan.partBytes, bytes - index * plan.partBytes), ETag: `"part-${index}"`,
  }));
  const header = Buffer.alloc(16);
  header.write('ftyp', 4);
  send.mockRejectedValueOnce(missing()).mockResolvedValueOnce({ Parts: parts })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ ContentType: 'video/mp4', ContentLength: bytes, VersionId: 'video-version' })
    .mockResolvedValueOnce({ ContentLength: header.length, Body: Readable.from([header]) })
    .mockRejectedValueOnce(missing())
    .mockResolvedValueOnce({});
  await post(root + '/complete', { ticket: plan.ticket }).expect(201);
  const calls = send.mock.calls.map(([command]) => command);
  expect(calls[3]?.input).toMatchObject({
    MultipartUpload: { Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) },
  });
  expect(calls[5]?.input).toMatchObject({ Range: 'bytes=0-15', VersionId: 'video-version' });
  await post(root, { mime: 'video/mp4', bytes: bytes + 1 }).expect(413);
});

it('checks premium enrollment before contacting storage and signs authorized range-capable playback', async () => {
  db.course.findFirst.mockResolvedValue({ id: courseId, status: 'PUBLISHED', thumbnailUrl: null, lessons: [{ isPreview: true }] });
  await request(app).get(play + '?signed=1').expect(403);
  db.session.findUnique.mockResolvedValue(account('USER'));
  db.directEnrollment.findUnique.mockResolvedValue({ status: 'REVOKED' });
  await request(app).get(play + '?signed=1').set('Cookie', cookie).expect(403);
  expect(send).not.toHaveBeenCalled();

  db.directEnrollment.findUnique.mockResolvedValue({ status: 'ACTIVE', expiresAt: null });
  send.mockResolvedValue({ ContentType: 'video/webm', VersionId: 'verified-version' });
  const response = await request(app).get(play + '?signed=1').set('Cookie', cookie).expect(200);
  const url = new URL(response.body.data.url);
  expect(url.origin).toBe(config.B2_S3_ENDPOINT);
  expect(url.searchParams.get('versionId')).toBe('verified-version');
  expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  expect(url.searchParams.get('X-Amz-SignedHeaders')).not.toContain('range');
  expect(response.headers['cache-control']).toBe('private, no-store');
});
