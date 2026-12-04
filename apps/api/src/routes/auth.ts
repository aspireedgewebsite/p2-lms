import { Router } from 'express';
import type { PlatformRole } from '@prisma/client';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncRoute, fail } from '../lib/http.js';
import { adminSessionPrefix, cookieConfig, cookieName, DEVICE_TRUST_MS, deviceCookieName, randomToken, SESSION_DURATION_MS, sha256, STUDENT_IDLE_MS } from '../lib/security.js';
import { requireAuth } from '../middleware/auth.js';
import { adminTotpSecret, matchingTotpStep } from '../lib/admin-totp.js';
import { captchaConfig, requireCaptcha } from '../lib/captcha.js';
import { registerSchema, registerStudent } from '../lib/student-registration.js';
import { createEmailOtp, otpAttempts, otpConfig, otpCooldownSeconds, otpHash, otpSecret, sendEmailOtp } from '../lib/registration-otp.js';

const router = Router();
const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform(v => v.toLowerCase()),
  password: z.string().min(1).max(128),
  otp: z.string().regex(/^\d{6}$/).optional(),
  method: z.enum(['email', 'totp']).optional(),
  tenantSlug: z.string().regex(/^[a-z0-9-]{2,50}$/).optional(),
});
const emailInput = loginSchema.shape.email;
const dummyPassword = argon2.hash(randomToken());
async function issueSession(userId: string, tenantId: string | null, res: import('express').Response, admin: boolean) {
  const raw = randomToken();
  const csrfToken = (admin ? adminSessionPrefix : '') + randomToken();
  await prisma.session.create({ data: {
    tokenHash: sha256(raw), csrfToken, userId, tenantId,
    expiresAt: new Date(Date.now() + (admin ? SESSION_DURATION_MS : STUDENT_IDLE_MS)),
  } });
  res.cookie(cookieName, raw, cookieConfig());
  return csrfToken;
}
type LoginUser = { id: string; email: string; name: string; platformRole: PlatformRole; passwordHash: string | null;
  emailVerifiedAt: Date | null; emailOtpHash: string | null };
async function sendLoginCode(user: LoginUser, purpose: 'admin-login' | 'login') {
  const config = otpConfig(user.email);
  const challenge = createEmailOtp(user.email, config.secret, user.emailOtpHash);
  const cutoff = new Date(Date.now() - otpCooldownSeconds * 1000);
  const claimed = await prisma.user.updateMany({
    where: { id: user.id, platformRole: user.platformRole, passwordHash: user.passwordHash,
      OR: [{ emailOtpLastSentAt: null }, { emailOtpLastSentAt: { lte: cutoff } }] },
    data: challenge.fields,
  });
  if (claimed.count && !await sendEmailOtp(user.email, user.name, challenge.code, config, purpose)) {
    await prisma.user.updateMany({ where: { id: user.id, emailOtpHash: challenge.fields.emailOtpHash },
      data: { emailOtpHash: null, emailOtpExpiresAt: null, emailOtpLastSentAt: null } });
    fail(503, 'OTP_DELIVERY_FAILED', 'Unable to send a sign-in code. Try again.');
  }
}
async function consumeLoginCode(user: LoginUser, otp: string) {
  const now = new Date();
  const where = {
    id: user.id, platformRole: user.platformRole, passwordHash: user.passwordHash,
    emailOtpHash: user.emailOtpHash, emailOtpExpiresAt: { gt: now }, emailOtpAttempts: { lt: otpAttempts },
  };
  if (!user.emailOtpHash || user.emailOtpHash !== otpHash(user.email, otp, otpSecret())) {
    await prisma.user.updateMany({ where, data: { emailOtpAttempts: { increment: 1 } } });
    fail(401, 'OTP_INVALID', 'The sign-in code is incorrect, expired, or out of attempts.');
  }
  const consumed = await prisma.user.updateMany({ where, data: {
    emailVerifiedAt: user.emailVerifiedAt ?? now, emailOtpHash: null, emailOtpExpiresAt: null, emailOtpAttempts: 0, emailOtpLastSentAt: null,
  } });
  if (!consumed.count) fail(401, 'OTP_INVALID', 'The sign-in code is incorrect, expired, or out of attempts.');
}
const deviceCookieConfig = () => ({ ...cookieConfig(), maxAge: DEVICE_TRUST_MS });
const deviceToken = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;

router.get('/captcha', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const config = captchaConfig();
  res.json({ data: config?.siteKey ? { provider: config.provider, siteKey: config.siteKey } : null });
});

router.post('/register', asyncRoute(async (req, res) => {
  await requireCaptcha(req, 'register');
  const { captchaToken: _captchaToken, ...fields } = req.body;
  const { delivered, resendAfterSeconds, delivery } = await registerStudent(registerSchema.parse(fields));
  res.status(201).json({ data: { delivered, resendAfterSeconds, ...(delivery ? { delivery } : {}) } });
}));

router.post('/verify-email', asyncRoute(async (req, res) => {
  const { email, otp } = z.object({ email: emailInput, otp: z.string().regex(/^[0-9]{6}$/) }).strict().parse(req.body);
  const now = new Date();
  const where = { email, emailVerifiedAt: null, directStudent: { status: 'ACTIVE' as const }, emailOtpExpiresAt: { gt: now }, emailOtpAttempts: { lt: otpAttempts } };
  const current = await prisma.user.findFirst({ where, select: { emailOtpHash: true, emailOtpLastSentAt: true } });
  const hash = otpHash(email, otp, otpSecret());
  const result = await prisma.user.updateMany({
    where: { ...where, emailOtpHash: hash },
    data: { emailVerifiedAt: now, emailOtpHash: null, emailOtpExpiresAt: null, emailOtpAttempts: 0, emailOtpLastSentAt: null },
  });
  if (!result.count) {
    if (current?.emailOtpHash && current.emailOtpHash !== hash) await prisma.user.updateMany({ where: { ...where, emailOtpHash: current?.emailOtpHash ?? null, emailOtpLastSentAt: current?.emailOtpLastSentAt ?? null }, data: { emailOtpAttempts: { increment: 1 } } });
    fail(400, 'OTP_INVALID', 'The code is incorrect, expired, or out of attempts. Request a new code if needed.');
  }
  res.json({ data: { verified: true } });
}));

router.post('/resend-otp', asyncRoute(async (req, res) => {
  const { email } = z.object({ email: emailInput }).strict().parse(req.body);
  const user = await prisma.user.findUnique({ where: { email }, select: {
    id: true, name: true, emailVerifiedAt: true, emailOtpHash: true, directStudent: { select: { status: true } },
  } });
  if (user?.directStudent?.status !== 'ACTIVE' || user.emailVerifiedAt) {
    fail(400, 'OTP_UNAVAILABLE', 'No pending student verification is available for this email.');
  }
  const config = otpConfig(email);
  const otp = createEmailOtp(email, config.secret, user.emailOtpHash);
  const cutoff = new Date(otp.fields.emailOtpLastSentAt.getTime() - otpCooldownSeconds * 1000);
  const result = await prisma.user.updateMany({
    where: { id: user.id, emailVerifiedAt: null, OR: [{ emailOtpLastSentAt: null }, { emailOtpLastSentAt: { lte: cutoff } }] },
    data: otp.fields,
  });
  if (!result.count) fail(429, 'OTP_COOLDOWN', 'Please wait before requesting another code.');
  const delivered = await sendEmailOtp(email, user.name, otp.code, config);
  res.json({ data: { delivered, resendAfterSeconds: otpCooldownSeconds, ...(config.channel === 'local' ? { delivery: 'local' } : {}) } });
}));

router.post('/login', asyncRoute(async (req, res) => {
  await requireCaptcha(req, 'login');
  const input = loginSchema.safeParse(req.body);
  if (!input.success) fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  const { email, password, tenantSlug, otp } = input.data;
  const user = await prisma.user.findUnique({ where: { email } });
  const validPassword = await argon2.verify(user?.passwordHash ?? await dummyPassword, password);
  if (!user?.passwordHash || !validPassword) {
    fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (tenantSlug) fail(403, 'COMPANY_LOGIN_DISABLED', 'Company login is no longer supported in Aspireedge Learning.');
  const tenantId: null = null;
  if (user.platformRole !== 'SUPER_ADMIN') {
    const student = await prisma.studentAccount.findUnique({ where: { userId: user.id } });
    if (!student || student.status !== 'ACTIVE' || !user.emailVerifiedAt) {
      fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    // The first sign-in on a browser needs an emailed code; that browser is then remembered.
    const now = new Date();
    const existingToken = deviceToken(req.cookies?.[deviceCookieName]);
    const trusted = existingToken && await prisma.trustedDevice.findFirst({
      where: { userId: user.id, deviceHash: sha256(existingToken), expiresAt: { gt: now } }, select: { id: true },
    });
    if (trusted) {
      await prisma.trustedDevice.update({ where: { id: trusted.id }, data: { lastUsedAt: now } });
    } else {
      if (!otp) {
        await sendLoginCode(user, 'login');
        res.status(202).json({ data: { challenge: 'email' } });
        return;
      }
      await consumeLoginCode(user, otp);
      const token = existingToken ?? randomToken();
      const expiresAt = new Date(now.getTime() + DEVICE_TRUST_MS);
      await prisma.trustedDevice.upsert({
        where: { userId_deviceHash: { userId: user.id, deviceHash: sha256(token) } },
        create: { userId: user.id, deviceHash: sha256(token), expiresAt },
        update: { expiresAt, lastUsedAt: now },
      });
      res.cookie(deviceCookieName, token, deviceCookieConfig());
    }
  } else {
    // An admin signs in with either an emailed code or an authenticator code. Unverified
    // mailboxes, and admins without an enrolled authenticator, can only use email.
    const totpSecret = adminTotpSecret(email);
    const method = !user.emailVerifiedAt || !totpSecret ? 'email' : input.data.method ?? (otp ? 'totp' : undefined);
    if (!method) {
      res.status(202).json({ data: { challenge: 'choose' } });
      return;
    }
    if (method === 'email' && !otp) {
      await sendLoginCode(user, 'admin-login');
      res.status(202).json({ data: { challenge: 'email' } });
      return;
    }
    if (method === 'email') {
      await consumeLoginCode(user, otp!);
    } else {
      if (!otp) {
        res.status(202).json({ data: { challenge: 'totp' } });
        return;
      }
      const usedAt = matchingTotpStep(totpSecret!, otp);
      if (!usedAt) fail(401, 'OTP_INVALID', 'Invalid or already used authenticator code.');
      const claimed = await prisma.user.updateMany({
        where: {
          id: user.id, platformRole: 'SUPER_ADMIN', passwordHash: user.passwordHash,
          emailVerifiedAt: { not: null },
          OR: [{ adminTotpLastUsedAt: null }, { adminTotpLastUsedAt: { lt: usedAt } }],
        },
        data: { adminTotpLastUsedAt: usedAt },
      });
      if (!claimed.count) fail(401, 'OTP_INVALID', 'Invalid or already used authenticator code.');
    }
  }
  // Invalidate the old session if a user signs in again in the same browser.
  const oldCookie = req.cookies?.[cookieName];
  if (typeof oldCookie === 'string') await prisma.session.deleteMany({ where: { tokenHash: sha256(oldCookie) } });
  const csrfToken = await issueSession(user.id, tenantId, res, user.platformRole === 'SUPER_ADMIN');
  res.json({ data: { user: { id: user.id, name: user.name, email: user.email },
    scope: tenantId ? 'TENANT' : user.platformRole === 'SUPER_ADMIN' ? 'PLATFORM' : 'STUDENT', csrfToken } });
}));

router.get('/me', requireAuth, asyncRoute(async (req, res) => {
  const auth = req.auth!;
  const [user, tenant] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { id: true, name: true, email: true, directStudent: { select: { studentCode: true, gender: true } } } }),
    auth.tenantId ? prisma.tenant.findUnique({ where: { id: auth.tenantId }, select: { id: true, name: true, slug: true } }) : Promise.resolve(null),
  ]);
  res.json({ data: { user, tenant, roles: auth.roles, scope: auth.tenantId ? 'TENANT' : auth.platformRole === 'SUPER_ADMIN' ? 'PLATFORM' : 'STUDENT', csrfToken: auth.csrfToken } });
}));

router.post('/logout', requireAuth, asyncRoute(async (req, res) => {
  const raw = req.cookies?.[cookieName];
  if (raw && typeof raw === 'string') {
    await prisma.session.deleteMany({ where: { tokenHash: sha256(raw) } });
  }
  res.clearCookie(cookieName, { path: '/', sameSite: 'lax', secure: cookieConfig().secure });
  res.json({ data: { success: true } });
}));

export default router;
