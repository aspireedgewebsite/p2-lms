import { createHmac, timingSafeEqual } from 'node:crypto';
import { S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { fail } from './http.js';

export function storageEndpoint() {
  const endpoint = process.env.B2_S3_ENDPOINT?.trim();
  if (!endpoint) return undefined;
  try {
    const url = new URL(endpoint);
    if (url.protocol === 'https:' && url.hostname.endsWith('.backblazeb2.com') && url.href === url.origin + '/') return url.origin;
  } catch { /* Invalid endpoints stay unavailable. */ }
}

let client: S3Client | undefined;
export function b2Storage() {
  const endpoint = storageEndpoint();
  const region = process.env.B2_REGION?.trim();
  const bucket = process.env.B2_BUCKET?.trim();
  const accessKeyId = process.env.B2_KEY_ID?.trim();
  const secretAccessKey = process.env.B2_APPLICATION_KEY?.trim();
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
    if (process.env.NODE_ENV === 'production' || endpoint || region || bucket || accessKeyId || secretAccessKey) {
      fail(503, 'STORAGE_UNCONFIGURED', 'Configure the Backblaze B2 storage settings.');
    }
    return null;
  }
  client ??= new S3Client({
    endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return { client, bucket, secretAccessKey };
}
export type B2Storage = NonNullable<ReturnType<typeof b2Storage>>;

export const objectMissing = (error: unknown) => error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
export const stagingKey = (courseId: string, assetId: string) => `course-media-staging/${courseId}/${assetId}`;
export const mediaKey = (courseId: string, assetId: string, revision: string) => `course-media/${courseId}/${assetId}/${revision}`;

const ticketSchema = z.object({
  actor: z.string(), courseId: z.string().uuid(), assetId: z.string().uuid(),
  mime: z.string(), bytes: z.number().int().positive(),
  uploadId: z.string().optional(), expires: z.number().int(),
});
export type UploadTicket = z.infer<typeof ticketSchema>;
function signature(body: string, key: string) {
  return createHmac('sha256', key).update('aspireedge-course-upload-v1:').update(body).digest();
}

export function signUploadTicket(ticket: UploadTicket, key: string) {
  const body = Buffer.from(JSON.stringify(ticket)).toString('base64url');
  return body + '.' + signature(body, key).toString('base64url');
}

export function readUploadTicket(value: string, key: string, actor: string, courseId: string) {
  const [body, mac, extra] = value.split('.');
  if (!body || !mac || extra !== undefined) fail(403, 'INVALID_UPLOAD', 'The upload session is invalid.');
  const supplied = Buffer.from(mac, 'base64url');
  const expected = signature(body, key);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    fail(403, 'INVALID_UPLOAD', 'The upload session is invalid.');
  }
  const ticket = ticketSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString()));
  if (ticket.actor !== actor || ticket.courseId !== courseId) fail(403, 'INVALID_UPLOAD', 'The upload session belongs to another user or course.');
  if (ticket.expires <= Date.now()) fail(410, 'UPLOAD_EXPIRED', 'The upload session expired. Start a new upload.');
  return ticket;
}
