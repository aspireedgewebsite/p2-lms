import type { Certificate, Prisma } from '@prisma/client';
import { certificateSnapshot, renderCertificate } from './certificates.js';
import { prisma } from './prisma.js';
import { resendConfig, sendResendEmail } from './resend.js';

export const certificateMailMaxAttempts = 8;

export async function queueCertificateEmail(tx: Prisma.TransactionClient, certificate: Certificate, recipient: string) {
  const snapshot = certificateSnapshot.parse(certificate.snapshot);
  await tx.emailJob.create({ data: {
    certificateId: certificate.id,
    recipient,
    subject: 'Your Aspireedge certificate is ready',
    body: [
      `Hello ${snapshot.studentName},`,
      `Your certificate for ${snapshot.courseTitle} is attached.`,
      `Verify it here: ${snapshot.verificationOrigin}/verify-certificate/${certificate.id}`,
    ].join('\n\n'),
  } });
}

export async function deliverCertificateEmails() {
  const config = resendConfig();
  if (!config) return;
  const now = new Date();
  const pending = {
    deliveredAt: null, attempts: { lt: certificateMailMaxAttempts }, nextAttemptAt: { lte: now },
    certificate: { is: { revokedAt: null } },
  } satisfies Prisma.EmailJobWhereInput;
  const jobs = await prisma.emailJob.findMany({
    where: pending, include: { certificate: { include: { course: { select: { track: true, durationHours: true } } } } },
    orderBy: { nextAttemptAt: 'asc' }, take: 10,
  });
  for (const { certificate, ...job } of jobs) {
    if (!certificate) continue;
    const claimed = await prisma.emailJob.updateMany({
      where: { ...pending, id: job.id, attempts: job.attempts },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 60_000 * 2 ** job.attempts) },
    });
    if (!claimed.count) continue;
    try {
      const pdf = await renderCertificate(certificate);
      const result = await sendResendEmail(config, {
        to: job.recipient, subject: job.subject, text: job.body,
        attachments: [{ filename: `aspireedge-certificate-${certificate.id}.pdf`, content: pdf.toString('base64') }],
      }, `certificate/${certificate.id}`);
      if (result.ok) await prisma.emailJob.updateMany({ where: { id: job.id }, data: { deliveredAt: new Date() } });
      else console.error('[CERTIFICATE_MAIL]', result.code);
    } catch {
      console.error('[CERTIFICATE_MAIL] Delivery attempt failed.');
    }
  }
}
