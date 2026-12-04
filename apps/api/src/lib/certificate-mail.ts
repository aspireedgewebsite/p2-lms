import type { Certificate, Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { certificateSnapshot, renderCertificate } from './certificates.js';
import { prisma } from './prisma.js';
import { emailSignature, resendConfig, sendResendEmail } from './resend.js';
import { HttpError } from './http.js';
import { safeErrorDetails } from './safe-error-log.js';

export const certificateMailMaxAttempts = 8;
const retryWindowMs = 23 * 60 * 60 * 1000;

async function databaseStep<T>(stage: string, query: () => PromiseLike<T>): Promise<T> {
  try {
    return await query();
  } catch (error) {
    console.error('[CERTIFICATE_MAIL]', { stage, ...safeErrorDetails(error) });
    throw error;
  }
}

export async function queueCertificateEmail(tx: Prisma.TransactionClient, certificate: Certificate, recipient: string) {
  const snapshot = certificateSnapshot.parse(certificate.snapshot);
  await tx.emailJob.create({ data: {
    certificateId: certificate.id,
    recipient,
    subject: 'Your Aspireedge Learning certificate is ready',
    body: [
      `Hello ${snapshot.studentName},`,
      `Your certificate for ${snapshot.courseTitle} is attached.`,
      `Verify it here: ${snapshot.verificationOrigin}/verify-certificate/${certificate.id}`,
      emailSignature,
    ].join('\n\n'),
  } });
}

export async function deliverCertificateEmails() {
  const config = resendConfig();
  if (!config) return;
  const now = new Date();
  const pending = {
    certificateId: { not: null }, deliveredAt: null,
    attempts: { lt: certificateMailMaxAttempts }, nextAttemptAt: { lte: now },
    certificate: { is: { revokedAt: null } },
  } satisfies Prisma.EmailJobWhereInput;
  const jobs = await databaseStep('find pending jobs', () => prisma.emailJob.findMany({
    where: pending, select: {
      id: true, recipient: true, subject: true, body: true, attempts: true, createdAt: true,
      certificate: { select: {
        id: true, courseId: true, issuedAt: true, revokedAt: true, snapshot: true,
        course: { select: { track: true, durationHours: true } },
      } },
    },
    orderBy: { nextAttemptAt: 'asc' }, take: 10,
  }));
  for (const { certificate, ...job } of jobs) {
    if (!certificate) continue;
    const current = { ...pending, id: job.id, attempts: job.attempts };
    if (job.attempts > 0 && Date.now() - job.createdAt.getTime() >= retryWindowMs) {
      const expired = await databaseStep('expire stale retry', () => prisma.emailJob.updateMany({
        where: current, data: { attempts: certificateMailMaxAttempts },
      }));
      if (expired.count) console.error('[CERTIFICATE_MAIL]', { stage: 'expire stale retry', reason: 'Automatic deduplication window elapsed.' });
      continue;
    }
    const attempt = job.attempts + 1;
    const claimed = await databaseStep('claim pending job', () => prisma.emailJob.updateMany({
      where: current, data: { attempts: attempt, nextAttemptAt: new Date(Date.now() + 60_000 * 2 ** job.attempts) },
    }));
    if (!claimed.count) continue;
    const claimedJob = { id: job.id, deliveredAt: null, attempts: attempt };
    async function stopRetrying() {
      await databaseStep('record permanent failure', () => prisma.emailJob.updateMany({
        where: claimedJob, data: { attempts: certificateMailMaxAttempts },
      }));
    }
    let pdf: Buffer;
    try {
      pdf = await renderCertificate(certificate);
    } catch (error) {
      console.error('[CERTIFICATE_MAIL]', { stage: 'render certificate PDF', attempt, ...safeErrorDetails(error) });
      if (error instanceof HttpError && ['CERTIFICATE_SIGNATURE_STAMP_REQUIRED', 'CERTIFICATE_VERIFICATION_ORIGIN_REQUIRED'].includes(error.code)) {
        // Issuance is still valid. Release the attempt and pause the worker for a configuration fix.
        await databaseStep('release configuration-blocked job', () => prisma.emailJob.updateMany({
          where: claimedJob, data: { attempts: job.attempts },
        }));
        throw error;
      }
      if (error instanceof HttpError || error instanceof ZodError) await stopRetrying();
      continue;
    }
    const eligible = await databaseStep('recheck job before send', () => prisma.emailJob.count({
      where: { ...claimedJob, certificate: { is: { revokedAt: null } } },
    }));
    if (!eligible) continue;
    const result = await sendResendEmail(config, {
      to: job.recipient, subject: job.subject, text: job.body,
      attachments: [{ filename: `aspireedge-certificate-${certificate.id}.pdf`, content: pdf.toString('base64') }],
    }, `certificate/${certificate.id}`);
    if (result.ok) {
      await databaseStep('record accepted delivery', () => prisma.emailJob.updateMany({
        where: { id: job.id, deliveredAt: null }, data: { deliveredAt: new Date() },
      }));
      continue;
    }
    const status = result.providerStatus;
    console.error('[CERTIFICATE_MAIL]', { stage: 'send PDF via Resend', code: result.code, providerStatus: status, attempt });
    if (status === 401 || status === 403) {
      // A provider rejection confirms that this request did not send.
      await databaseStep('release provider-blocked job', () => prisma.emailJob.updateMany({
        where: claimedJob, data: { attempts: job.attempts },
      }));
      throw new HttpError(503, 'RESEND_CONFIGURATION_REJECTED', 'The provider rejected the email configuration.');
    }
    if (result.code === 'RESEND_IDEMPOTENCY_CONFLICT'
      || (status && status >= 400 && status < 500 && ![408, 409, 429].includes(status))) {
      await stopRetrying();
    }
    if (status === 429) throw new HttpError(503, 'RESEND_RATE_LIMITED', 'The provider temporarily rate-limited email delivery.');
  }
}
