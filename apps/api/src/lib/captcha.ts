import type { Request } from 'express';
import { z } from 'zod';
import { fail } from './http.js';

const turnstileOrigin = 'https://challenges.cloudflare.com';
export const turnstileSiteKey = () => process.env.TURNSTILE_SITE_KEY?.trim() ?? '';

export function captchaConfig() {
  const siteKey = turnstileSiteKey();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim() ?? '';
  if (siteKey) {
    return { provider: 'turnstile' as const, siteKey, secret };
  }
  const hcaptchaSiteKey = process.env.HCAPTCHA_SITE_KEY?.trim();
  const hcaptchaSecret = process.env.HCAPTCHA_SECRET_KEY?.trim();
  if (hcaptchaSiteKey && hcaptchaSecret) {
    return { provider: 'hcaptcha' as const, siteKey: hcaptchaSiteKey, secret: hcaptchaSecret };
  }
  if (secret) return { provider: 'turnstile' as const, siteKey, secret };
}

export function captchaCspSources() {
  const provider = captchaConfig()?.provider;
  const hcaptcha = provider === 'hcaptcha' ? ['https://hcaptcha.com', 'https://*.hcaptcha.com'] : [];
  return { widget: provider === 'turnstile' ? [turnstileOrigin] : hcaptcha, hcaptcha };
}

const verification = z.object({ success: z.boolean(), hostname: z.string().optional(), action: z.string().optional() });

export async function requireCaptcha(req: Request, action: 'login' | 'register') {
  const token = req.body?.captchaToken as unknown;
  if (typeof token !== 'string' || token.length > 2048 || !token.trim()) {
    fail(400, 'CAPTCHA_REQUIRED', 'Complete the security check before continuing.');
  }
  const config = captchaConfig();
  if (!config?.secret) fail(503, 'CAPTCHA_UNAVAILABLE', 'The security check is unavailable. Try again later.');

  const turnstile = config.provider === 'turnstile';
  const endpoint = turnstile ? turnstileOrigin + '/turnstile/v0/siteverify' : 'https://api.hcaptcha.com/siteverify';
  const body = new URLSearchParams({ secret: config.secret, response: token });
  if (req.ip) body.set('remoteip', req.ip);
  if (!turnstile) body.set('sitekey', config.siteKey);
  let payload: unknown;
  try {
    const response = await fetch(endpoint, { method: 'POST', body, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) fail(503, 'CAPTCHA_UNAVAILABLE', 'The security check is unavailable. Try again later.');
    payload = await response.json();
  } catch {
    fail(503, 'CAPTCHA_UNAVAILABLE', 'The security check is unavailable. Try again later.');
  }
  const parsed = verification.safeParse(payload);
  const hostname = new URL(process.env.WEB_ORIGIN || 'http://localhost:5173').hostname;
  if (!parsed.success || !parsed.data.success || parsed.data.hostname !== hostname ||
      (turnstile && parsed.data.action !== action)) {
    fail(400, 'CAPTCHA_INVALID', 'The security check failed. Complete a new check and try again.');
  }
}
