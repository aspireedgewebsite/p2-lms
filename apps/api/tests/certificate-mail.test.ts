import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { HttpError } from '../src/lib/http.js';
import { safeErrorDetails } from '../src/lib/safe-error-log.js';

const { emailJob, renderCertificate, sendResendEmail } = vi.hoisted(() => ({
  emailJob: { findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
  renderCertificate: vi.fn(),
  sendResendEmail: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: { emailJob } }));
vi.mock('../src/lib/certificates.js', () => ({ renderCertificate }));
vi.mock('../src/lib/resend.js', () => ({
  resendConfig: () => ({ key: 'fake-key', from: 'sender@example.test' }),
  sendResendEmail,
}));

import { certificateMailMaxAttempts, deliverCertificateEmails } from '../src/lib/certificate-mail.js';

const job = {
  id: 'job-fixture', createdAt: new Date(), attempts: 0,
  recipient: 'student@example.test', subject: 'private subject', body: 'private body',
  certificate: { id: 'certificate-fixture' },
};

describe('certificate email worker', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    emailJob.findMany.mockResolvedValue([job]);
    emailJob.updateMany.mockResolvedValue({ count: 1 });
    emailJob.count.mockResolvedValue(1);
    renderCertificate.mockResolvedValue(Buffer.from('%PDF-'));
    sendResendEmail.mockResolvedValue({ ok: true });
  });

  it('claims only certificate jobs and sends one attachment with a stable key', async () => {
    await deliverCertificateEmails();
    expect(emailJob.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ certificateId: { not: null }, certificate: { is: { revokedAt: null } } }),
    }));
    expect(emailJob.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({ attempts: 0, id: job.id }),
      data: { attempts: 1, nextAttemptAt: expect.any(Date) },
    }));
    expect(sendResendEmail).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      attachments: [{ filename: 'aspireedge-certificate-certificate-fixture.pdf', content: 'JVBERi0=' }],
    }), 'certificate/certificate-fixture');
    expect(emailJob.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: { deliveredAt: expect.any(Date) },
    }));
  });

  it('never sends when another worker won the claim or the certificate was revoked', async () => {
    emailJob.updateMany.mockResolvedValueOnce({ count: 0 });
    await deliverCertificateEmails();
    expect(renderCertificate).not.toHaveBeenCalled();
    emailJob.count.mockResolvedValueOnce(0);
    await deliverCertificateEmails();
    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it('stops permanent provider failures and retains a delay for transient failures', async () => {
    sendResendEmail.mockResolvedValueOnce({ ok: false, providerStatus: 422, code: 'RESEND_REJECTED' });
    await deliverCertificateEmails();
    expect(emailJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { attempts: certificateMailMaxAttempts },
    }));
    emailJob.updateMany.mockClear();
    sendResendEmail.mockResolvedValueOnce({ ok: false, providerStatus: 503, code: 'RESEND_REJECTED' });
    await deliverCertificateEmails();
    expect(emailJob.updateMany).toHaveBeenCalledTimes(1);
    const claim = emailJob.updateMany.mock.calls[0]?.[0];
    expect(claim.data.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 55_000);
  });

  it('halts the batch for missing stamp configuration without using up the attempt', async () => {
    renderCertificate.mockRejectedValueOnce(new HttpError(503, 'CERTIFICATE_SIGNATURE_STAMP_REQUIRED', 'private file path'));
    await expect(deliverCertificateEmails()).rejects.toMatchObject({ code: 'CERTIFICATE_SIGNATURE_STAMP_REQUIRED' });
    expect(emailJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { attempts: 0 } }));
    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it('does not send an ambiguous retry outside the provider deduplication window', async () => {
    emailJob.findMany.mockResolvedValueOnce([{ ...job, attempts: 1, createdAt: new Date(0) }]);
    await deliverCertificateEmails();
    expect(sendResendEmail).not.toHaveBeenCalled();
    expect(emailJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: { attempts: certificateMailMaxAttempts },
    }));
  });
});

it('logs only allowlisted schema identifiers and application stack positions', () => {
  const error = new Prisma.PrismaClientKnownRequestError(
    'postgresql://secret@private-host/db student@example.test re_private-key', {
      code: 'P2022', clientVersion: 'test',
      meta: { modelName: 'EmailJob', column: 'EmailJob.nextAttemptAt', table: 'private@example.test', payload: 'secret-body' },
    },
  );
  error.stack = 'Error: private@example.test\n    at worker (/private/path/certificate-mail.ts:42:9)';
  expect(safeErrorDetails(error)).toEqual({
    name: 'PrismaClientKnownRequestError', message: 'A required database column was not found.',
    prismaCode: 'P2022', code: undefined, metadata: { modelName: 'EmailJob', column: 'EmailJob.nextAttemptAt' },
    stack: ['certificate-mail:42:9'],
  });
});
