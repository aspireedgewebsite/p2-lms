import { createHash, randomBytes } from 'node:crypto';
export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
// Student sessions end after 15 minutes without a request; each request extends them.
export const STUDENT_IDLE_MS = 15 * 60 * 1000;
// A browser that completed an emailed sign-in code skips the code for this long.
export const DEVICE_TRUST_MS = 180 * 24 * 60 * 60 * 1000;
export const deviceCookieName = 'aspireedge_device';
export const adminSessionPrefix = 'totp:';
export const cookieName = 'aspireedge_session';
export const cookieConfig = () => ({
  httpOnly: true as const,
  secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_DURATION_MS,
});
