import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {
  user: { findUnique: vi.fn(), updateMany: vi.fn() },
  session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  studentAccount: { findUnique: vi.fn() },
} }));
import { prisma } from '../src/lib/prisma.js';
import { app } from '../src/app.js';
import { otpHash } from '../src/lib/registration-otp.js';
import { sendResendEmail } from '../src/lib/resend.js';

vi.mock('../src/lib/resend.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/lib/resend.js')>(),
  sendResendEmail: vi.fn(),
}));

const otpSecret = 'test-only-otp-secret-at-least-32-bytes';
const adminEmail = 'admin@example.com';
const password = 'test-only-long-password';
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllEnvs());
describe('admin authentication', () => {
  it('requires an email code before issuing an admin session and marks the email verified', async () => {
    vi.stubEnv('EMAIL_OTP_SECRET', otpSecret);
    vi.stubEnv('RESEND_API_KEY', 'staging-only');
    vi.stubEnv('COOKIE_SECURE', 'true');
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
    const response = await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '123456' });
    expect(response.status).toBe(200);
    expect(response.body.data.scope).toBe('PLATFORM');
    expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    expect(response.headers['set-cookie'][0]).toMatch(/Secure/);
    expect(response.headers['set-cookie'][0]).toMatch(/Max-Age=/);
    expect(response.headers['set-cookie'][0]).toMatch(/SameSite=Lax/);
    expect(response.body.data.user.passwordHash).toBeUndefined();
    expect(prisma.session.create).toHaveBeenCalledOnce();
    expect(prisma.user.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ emailVerifiedAt: expect.any(Date), emailOtpHash: null }),
    }));
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 0 });
    await request(app).post('/api/v1/auth/login').send({ email: adminEmail, password, otp: '123456' }).expect(401);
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
    expect(response.status).toBe(403);
    expect(prisma.session.create).not.toHaveBeenCalled();
  });
});

describe('student registration', () => {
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
