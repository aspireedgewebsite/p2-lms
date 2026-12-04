import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import { createHmac } from 'node:crypto';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  studentAccount: { findUnique: vi.fn() },
} }));
import { prisma } from '../src/lib/prisma.js';
import { app } from '../src/app.js';
import { otpHash, sendEmailOtp } from '../src/lib/registration-otp.js';
import { sendResendEmail } from '../src/lib/resend.js';
import { adminTotpSecret, matchingTotpStep } from '../src/lib/admin-totp.js';

vi.mock('../src/lib/captcha.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/captcha.js')>(),
  requireCaptcha: vi.fn(),
}));

vi.mock('../src/lib/resend.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/resend.js')>(),
  sendResendEmail: vi.fn(),
}));

const otpSecret = 'test-only-otp-secret-at-least-32-bytes';
const adminEmail = 'admin@example.com';
const password = 'test-only-long-password';
const totpKey = '12345678901234567890';
const totpSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
function currentCode() {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', totpKey).update(counter).digest();
  return String((digest.readUInt32BE(digest[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllEnvs());
describe('admin authentication', () => {
  it('validates the six-digit form of the RFC 6238 SHA-1 vector', () => {
    vi.stubEnv('ADMIN_TOTP_SECRETS', JSON.stringify({ [adminEmail]: totpSecret }));
    expect(matchingTotpStep(adminTotpSecret(adminEmail)!, '287082', 59_000)).toEqual(new Date(30_000));
    expect(matchingTotpStep(adminTotpSecret(adminEmail)!, '287082', 120_000)).toBeNull();
  });
  it('requires email verification and an authenticator code before issuing an admin session', async () => {
    vi.stubEnv('EMAIL_OTP_SECRET', otpSecret);
    vi.stubEnv('RESEND_API_KEY', 'staging-only');
    vi.stubEnv('COOKIE_SECURE', 'true');
    vi.stubEnv('ADMIN_TOTP_SECRETS', JSON.stringify({ [adminEmail]: totpSecret }));
    const admin = { id: 'admin', email: adminEmail, name: 'Admin', platformRole: 'SUPER_ADMIN',
      passwordHash: await argon2.hash(password), emailVerifiedAt: null };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(admin as never);
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(sendResendEmail).mockResolvedValue({ ok: true, id: 'staging' });
    const challenge = await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password }).expect(202);
    expect(challenge.headers['set-cookie']).toBeUndefined();
    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(sendResendEmail).toHaveBeenCalledOnce();

    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...admin, emailOtpHash: otpHash(adminEmail, '123456', otpSecret) } as never);
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '123456' })
      .expect(202, { data: { challenge: 'totp' } });
    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ emailVerifiedAt: expect.any(Date), emailOtpHash: null }),
    }));
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...admin, emailVerifiedAt: new Date() } as never);
    const otp = currentCode();
    const response = await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp });
    expect(response.status).toBe(200);
    expect(response.body.data.scope).toBe('PLATFORM');
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect(response.headers['set-cookie'][0]).toMatch(/Secure/);
    expect(response.headers['set-cookie'][0]).toMatch(/Max-Age=/);
    expect(response.headers['set-cookie'][0]).toMatch(/SameSite=Lax/);
    expect(response.body.data.user.passwordHash).toBeUndefined();
    expect(prisma.session.create).toHaveBeenCalledOnce();
    expect(response.body.data.csrfToken).toMatch(/^totp:/);
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 0 });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp }).expect(401);
    expect(prisma.session.create).toHaveBeenCalledOnce();
  });
  it('returns the same error for a missing account or wrong password', async () => {
    const credentials = { email: 'admin@example.com', password: 'wrong-password' };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    const absent = await request(app).post('/api/v1/auth/login').send(credentials);
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ passwordHash: await argon2.hash('test-only-long-password') } as never);
    const wrong = await request(app).post('/api/v1/auth/login').send(credentials);
    expect(absent.status).toBe(401);
    expect(wrong.body).toEqual(absent.body);
    expect(prisma.session.create).not.toHaveBeenCalled();
  });
  it('does not grant administrator access to ordinary users', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'student', platformRole: 'USER', passwordHash: await argon2.hash('test-only-long-password') } as never);
    vi.mocked(prisma.studentAccount.findUnique).mockResolvedValue(null);
    const response = await request(app).post('/api/v1/auth/login').send({ email: 'student@example.com', password: 'test-only-long-password', platformRole: 'SUPER_ADMIN' });
    expect(response.status).toBe(401);
    expect(prisma.session.create).not.toHaveBeenCalled();
  });
  it('locks repeated failures across clients for the same account', async () => {
    const email = 'lockout@example.invalid';
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    for (let attempt = 0; attempt < 5; attempt++) {
      await request(app).post('/api/v1/auth/login').send({ email, password }).expect(401);
    }
    await request(app).post('/api/v1/auth/login').send({ email: 'LOCKOUT@example.invalid', password }).expect(429);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(5);
  });
});

describe('student registration', () => {
  it('renders HTML metacharacters in an email name as literal text', async () => {
    vi.mocked(sendResendEmail).mockResolvedValue({ ok: true, id: 'fixture' });
    await sendEmailOtp('fixture@example.invalid', '<script>alert(1)</script>', '123456', {
      channel: 'resend', secret: otpSecret, key: 'fixture', from: 'fixture@example.invalid',
    });
    const message = vi.mocked(sendResendEmail).mock.calls[0]?.[1];
    expect(message?.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(message?.html).not.toContain('<script>');
  });
  it.each([undefined, 'INVALID'])('requires a valid gender selection (%s)', async gender => {
    const response = await request(app).post('/api/v1/auth/register').send({
      name: 'Test Student',
      phone: '9876543210',
      email: 'student@example.invalid',
      password: 'test-only-long-password',
      confirmPassword: 'test-only-long-password',
      gender,
    });
    expect(response.status).toBe(422);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
