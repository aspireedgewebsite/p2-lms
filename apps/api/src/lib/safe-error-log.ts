import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';

const prismaMessages: Readonly<Record<string, string>> = {
  P1000: 'Database authentication failed.',
  P1001: 'Database server could not be reached.',
  P1002: 'Database connection timed out.',
  P1017: 'The database closed the connection.',
  P2002: 'A database uniqueness constraint was violated.',
  P2003: 'A database foreign key constraint was violated.',
  P2021: 'A required database table was not found.',
  P2022: 'A required database column was not found.',
  P2024: 'Timed out waiting for a database connection.',
  P2025: 'A required database record was not found.',
  P2034: 'The database transaction had a write conflict.',
};
const safeFields = new Set([
  'EmailJob', 'Certificate', 'CertificateRequest', 'Course', 'DirectEnrollment', 'User', 'StudentAccount',
  'certificateId', 'nextAttemptAt', 'deliveredAt', 'attempts', 'createdAt', 'courseId', 'revokedAt', 'issuedAt',
  'enrollmentId', 'requestedAt', 'reviewedAt', 'rejectionReason', 'snapshot', 'track', 'durationHours',
  'EmailJob_certificateId_key', 'EmailJob_certificateId_fkey', 'CertificateRequest_enrollmentId_fkey',
]);
const safeCodes: Readonly<Record<string, string>> = {
  CERTIFICATE_SIGNATURE_STAMP_REQUIRED: 'The certificate stamp file is missing, unreadable, or invalid.',
  CERTIFICATE_FONT_REQUIRED: 'The certificate requires a configured font.',
  CERTIFICATE_FONT_UNAVAILABLE: 'The configured certificate font is unreadable or invalid.',
  CERTIFICATE_VERIFICATION_ORIGIN_REQUIRED: 'The certificate verification origin is invalid.',
  CERTIFICATE_REVOKED: 'The certificate was revoked.',
  RESEND_CONFIGURATION_REJECTED: 'The email provider rejected the sender configuration or credentials.',
  RESEND_RATE_LIMITED: 'The email provider temporarily rate-limited delivery.',
};
const safeErrorNames = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'HttpError']);

function safeIdentifier(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const parts = value.replace(/["`]/g, '').split('.');
  return parts.every(part => part === 'public' || safeFields.has(part)) ? parts.join('.') : undefined;
}

export function safeErrorDetails(error: unknown) {
  const known = error instanceof Prisma.PrismaClientKnownRequestError;
  const initialization = error instanceof Prisma.PrismaClientInitializationError;
  const prismaCode = known ? error.code : initialization ? error.errorCode : undefined;
  const code = prismaCode && /^P\d{4}$/.test(prismaCode) ? prismaCode : undefined;
  const metadata: Record<string, string> = {};
  if (known) {
    for (const field of ['modelName', 'table', 'column', 'field_name', 'constraint']) {
      const value = safeIdentifier(error.meta?.[field]);
      if (value) metadata[field] = value;
    }
  }
  const applicationCode = error instanceof Error && 'code' in error && typeof error.code === 'string'
    && Object.hasOwn(safeCodes, error.code) ? error.code : undefined;
  const name = known ? 'PrismaClientKnownRequestError' : initialization ? 'PrismaClientInitializationError'
    : error instanceof ZodError ? 'ZodError'
      : error instanceof Error ? (safeErrorNames.has(error.name) ? error.name : 'Error') : 'UnknownError';
  // Skip the message line and retain only known application filenames and numeric positions.
  const stack = error instanceof Error ? (error.stack ?? '').split('\n').slice(1).flatMap(frame => {
    const match = frame.match(/^\s*at [^\r\n]*[\\/](certificate-mail|certificates|certificate-design|resend|server|http)\.(?:ts|js):(\d+):(\d+)\)?\s*$/);
    return match ? [`${match[1]}:${match[2]}:${match[3]}`] : [];
  }).slice(0, 6) : [];
  return {
    name,
    message: (code && prismaMessages[code]) || (applicationCode && safeCodes[applicationCode])
      || (error instanceof ZodError ? 'Stored data failed schema validation.' : 'An unexpected operation failed.'),
    prismaCode: code, code: applicationCode, metadata, stack,
  };
}
