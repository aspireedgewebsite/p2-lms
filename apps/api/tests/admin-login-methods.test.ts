import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import { createHmac } from 'node:crypto';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  studentAccount: { findUnique: vi.fn() },
} }));
import { prisma } from '../src/lib/prisma.js';
import { app } from '../src/app.js';
import { otpHash, sendEmailOtp } from '../src/lib/registration-otp.js';
import { sendResendEmail } from '../src/lib/resend.js';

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
describe('admin sign-in method choice', () => {
  it('offers a verified admin the choice and accepts an authenticator code', async () => {
    const adminEmail = 'admin-totp@example.com';
    vi.stubEnv('COOKIE_SECURE', 'true');
    vi.stubEnv('ADMIN_TOTP_SECRETS', JSON.stringify({ [adminEmail]: totpSecret }));
    const admin = { id: 'admin', email: adminEmail, name: 'Admin', platformRole: 'SUPER_ADMIN',
      passwordHash: await argon2.hash(password), emailVerifiedAt: new Date() };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(admin as never);
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password })
      .expect(202, { data: { challenge: 'choose' } });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, method: 'totp' })
      .expect(202, { data: { challenge: 'totp' } });
    expect(sendResendEmail).not.toHaveBeenCalled();
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '000000', method: 'totp' }).expect(401);
    const otp = currentCode();
    const response = await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp, method: 'totp' });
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
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp, method: 'totp' }).expect(401);
    expect(prisma.session.create).toHaveBeenCalledOnce();
  });
  it('lets a verified admin choose an emailed code instead', async () => {
    const adminEmail = 'admin-email@example.com';
    vi.stubEnv('EMAIL_OTP_SECRET', otpSecret);
    vi.stubEnv('RESEND_API_KEY', 'staging-only');
    vi.stubEnv('ADMIN_TOTP_SECRETS', JSON.stringify({ [adminEmail]: totpSecret }));
    const admin = { id: 'admin', email: adminEmail, name: 'Admin', platformRole: 'SUPER_ADMIN',
      passwordHash: await argon2.hash(password), emailVerifiedAt: new Date() };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(admin as never);
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(sendResendEmail).mockResolvedValue({ ok: true, id: 'staging' });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, method: 'email' })
      .expect(202, { data: { challenge: 'email' } });
    expect(sendResendEmail).toHaveBeenCalledOnce();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...admin, emailOtpHash: otpHash(adminEmail, '123456', otpSecret) } as never);
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '654321', method: 'email' }).expect(401);
    expect(prisma.session.create).not.toHaveBeenCalled();
    const response = await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '123456', method: 'email' });
    expect(response.status).toBe(200);
    expect(response.body.data.scope).toBe('PLATFORM');
    expect(prisma.session.create).toHaveBeenCalledOnce();
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 0 });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '123456', method: 'email' }).expect(401);
    expect(prisma.session.create).toHaveBeenCalledOnce();
  });
  it('uses the emailed code when no authenticator is enrolled', async () => {
    const adminEmail = 'admin-none@example.com';
    vi.stubEnv('EMAIL_OTP_SECRET', otpSecret);
    vi.stubEnv('RESEND_API_KEY', 'staging-only');
    vi.stubEnv('ADMIN_TOTP_SECRETS', '{}');
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'admin', email: adminEmail, name: 'Admin', platformRole: 'SUPER_ADMIN',
      passwordHash: await argon2.hash(password), emailVerifiedAt: new Date() } as never);
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(sendResendEmail).mockResolvedValue({ ok: true, id: 'staging' });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, method: 'totp' })
      .expect(202, { data: { challenge: 'email' } });
    expect(sendResendEmail).toHaveBeenCalledOnce();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });
});
