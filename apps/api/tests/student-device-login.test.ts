import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {
  user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), updateMany: vi.fn() },
  session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  studentAccount: { findUnique: vi.fn() },
  trustedDevice: { findFirst: vi.fn(), update: vi.fn(), upsert: vi.fn() },
} }));
import { prisma } from '../src/lib/prisma.js';
import { app } from '../src/app.js';
import { otpHash } from '../src/lib/registration-otp.js';
import { sendResendEmail } from '../src/lib/resend.js';
import { sha256, STUDENT_IDLE_MS } from '../src/lib/security.js';

vi.mock('../src/lib/captcha.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/captcha.js')>(),
  requireCaptcha: vi.fn(),
}));
vi.mock('../src/lib/resend.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/resend.js')>(),
  sendResendEmail: vi.fn(),
}));

const otpSecret = 'test-only-otp-secret-at-least-32-bytes';
const password = 'test-only-long-password';
const knownDevice = 'a'.repeat(43);
const passwordHash = argon2.hash(password);
async function student(email: string) {
  return { id: 'student-' + email, email, name: 'Student', platformRole: 'USER',
    passwordHash: await passwordHash, emailVerifiedAt: new Date(), emailOtpHash: null };
}
const deviceCookie = (response: request.Response) =>
  ([] as string[]).concat(response.headers['set-cookie'] ?? []).find(value => value.startsWith('aspireedge_device='));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('EMAIL_OTP_SECRET', otpSecret);
  vi.stubEnv('RESEND_API_KEY', 'staging-only');
  vi.mocked(prisma.studentAccount.findUnique).mockResolvedValue({ status: 'ACTIVE' } as never);
  vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
  vi.mocked(sendResendEmail).mockResolvedValue({ ok: true, id: 'fixture' });
});
afterEach(() => vi.unstubAllEnvs());

describe('student sign-in on a new device', () => {
  it('emails a code instead of signing in on an unknown device', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(await student('new-device@example.com') as never);
    vi.mocked(prisma.trustedDevice.findFirst).mockResolvedValue(null);
    const response = await request(app).post('/api/v1/auth/login')
      .send({ email: 'new-device@example.com', password }).expect(202, { data: { challenge: 'email' } });
    expect(sendResendEmail).toHaveBeenCalledOnce();
    expect(vi.mocked(sendResendEmail).mock.calls[0]?.[1].subject).toBe('Your Aspireedge Learning sign-in code');
    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(deviceCookie(response)).toBeUndefined();
  });

  it('rejects a wrong code and remembers the device after the right one', async () => {
    const email = 'verify-device@example.com';
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...await student(email), emailOtpHash: otpHash(email, '123456', otpSecret) } as never);
    vi.mocked(prisma.trustedDevice.findFirst).mockResolvedValue(null);
    await request(app).post('/api/v1/auth/login').send({ email, password, otp: '654321' }).expect(401);
    expect(prisma.trustedDevice.upsert).not.toHaveBeenCalled();
    expect(prisma.session.create).not.toHaveBeenCalled();

    const response = await request(app).post('/api/v1/auth/login').send({ email, password, otp: '123456' }).expect(200);
    const cookie = deviceCookie(response)!;
    expect(cookie).toMatch(/HttpOnly/);
    const token = /^aspireedge_device=([^;]+)/.exec(cookie)![1]!;
    expect(prisma.trustedDevice.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ userId: 'student-' + email, deviceHash: sha256(token) }),
    }));
    const session = vi.mocked(prisma.session.create).mock.calls[0]![0].data;
    const lifetime = (session.expiresAt as Date).getTime() - Date.now();
    expect(lifetime).toBeLessThanOrEqual(STUDENT_IDLE_MS);
    expect(lifetime).toBeGreaterThan(STUDENT_IDLE_MS - 60_000);
  });

  it('signs in with only email and password on a remembered device', async () => {
    const email = 'known-device@example.com';
    vi.mocked(prisma.user.findUnique).mockResolvedValue(await student(email) as never);
    vi.mocked(prisma.trustedDevice.findFirst).mockResolvedValue({ id: 'device' } as never);
    await request(app).post('/api/v1/auth/login').set('Cookie', 'aspireedge_device=' + knownDevice)
      .send({ email, password }).expect(200);
    expect(prisma.trustedDevice.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'student-' + email, deviceHash: sha256(knownDevice) }),
    }));
    expect(sendResendEmail).not.toHaveBeenCalled();
    expect(prisma.session.create).toHaveBeenCalledOnce();
  });
});

describe('student idle timeout', () => {
  const sessionFor = (expiresAt: Date) => ({ id: 'session', userId: 'student', tenantId: null, csrfToken: 'csrf', expiresAt,
    user: { id: 'student', platformRole: 'USER', emailVerifiedAt: new Date(), directStudent: { status: 'ACTIVE' } }, tenant: null });

  it('extends an active student session by 15 minutes', async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue(sessionFor(new Date(Date.now() + 5 * 60_000)) as never);
    vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({ id: 'student', name: 'S', email: 's@example.com', directStudent: null } as never);
    await request(app).get('/api/v1/auth/me').set('Cookie', 'aspireedge_session=raw').expect(200);
    const extended = vi.mocked(prisma.session.updateMany).mock.calls[0]![0].data.expiresAt as Date;
    expect(extended.getTime() - Date.now()).toBeGreaterThan(STUDENT_IDLE_MS - 5_000);
  });

  it('signs a student out once 15 minutes pass without activity', async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue(sessionFor(new Date(Date.now() - 1000)) as never);
    await request(app).get('/api/v1/auth/me').set('Cookie', 'aspireedge_session=raw').expect(401);
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });
});
