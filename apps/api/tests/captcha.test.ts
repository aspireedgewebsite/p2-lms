import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/lib/prisma.js', () => ({ prisma: { user: { findUnique: vi.fn() } } }));

const url = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
let verify: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('WEB_ORIGIN', 'https://lms-staging.example.invalid');
  vi.stubEnv('TURNSTILE_SITE_KEY', 'fixture-site-key');
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'fixture-secret');
  verify = vi.fn();
  vi.stubGlobal('fetch', verify);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(['login', 'register'])('rejects missing and invalid CAPTCHA before %s processing', async action => {
  const { app } = await import('../src/app.js');
  const { prisma } = await import('../src/lib/prisma.js');
  const post = () => request(app).post('/api/v1/auth/' + action).set('X-Forwarded-For', '192.0.2.10');
  await post().send({}).expect(400, { error: { code: 'CAPTCHA_REQUIRED', message: 'Complete the security check before continuing.' } });
  expect(verify).not.toHaveBeenCalled();
  verify.mockResolvedValueOnce(Response.json({ success: false }));
  await post().send({ captchaToken: 'fixture-token' }).expect(400);
  const [endpoint, options] = verify.mock.calls[0]!;
  expect(endpoint).toBe(url);
  expect(options.body.get('remoteip')).toBe('192.0.2.10');
  expect(prisma.user.findUnique).not.toHaveBeenCalled();
});

it('rejects a challenge from another hostname or action', async () => {
  const { app } = await import('../src/app.js');
  const post = () => request(app).post('/api/v1/auth/login').send({ captchaToken: 'fixture-token' });
  verify.mockResolvedValueOnce(Response.json({ success: true, hostname: 'wrong.example.invalid', action: 'login' }));
  await post().expect(400);
  verify.mockResolvedValueOnce(Response.json({ success: true, hostname: 'lms-staging.example.invalid', action: 'register' }));
  await post().expect(400);
});

it('exposes only the site key and applies Render proxy IP and account limits independently', async () => {
  vi.stubEnv('AUTH_LOGIN_IP_LIMIT', '2');
  vi.stubEnv('AUTH_ACCOUNT_FAILURE_LIMIT', '2');
  const { app } = await import('../src/app.js');
  const response = await request(app).get('/api/v1/auth/captcha').expect(200);
  expect(response.body).toEqual({ data: { provider: 'turnstile', siteKey: 'fixture-site-key' } });
  expect(response.headers['content-security-policy']).toContain('https://challenges.cloudflare.com');
  verify.mockImplementation(async () => Response.json({ success: true, hostname: 'lms-staging.example.invalid', action: 'login' }));
  const login = (ip: string, email: string) => request(app).post('/api/v1/auth/login')
    .set('X-Forwarded-For', '198.51.100.99, ' + ip)
    .send({ email, password: 'fixture-password', captchaToken: 'fixture-token' });
  await login('192.0.2.10', 'one@example.invalid').expect(401);
  await login('192.0.2.10', 'two@example.invalid').expect(401);
  await login('192.0.2.10', 'three@example.invalid').expect(429);
  await login('192.0.2.11', 'ONE@example.invalid').expect(401);
  await login('192.0.2.12', 'one@example.invalid').expect(429);
  await login('192.0.2.12', 'three@example.invalid').expect(401);
});

it('falls back to hCaptcha and binds verification to its site key', async () => {
  vi.stubEnv('TURNSTILE_SITE_KEY', '');
  vi.stubEnv('TURNSTILE_SECRET_KEY', '');
  vi.stubEnv('HCAPTCHA_SITE_KEY', 'fallback-site-key');
  vi.stubEnv('HCAPTCHA_SECRET_KEY', 'fallback-secret');
  const { app } = await import('../src/app.js');
  verify.mockResolvedValueOnce(Response.json({ success: true, hostname: 'lms-staging.example.invalid' }));
  const result = await request(app).post('/api/v1/auth/login').send({ captchaToken: 'fixture-token' }).expect(401);
  expect(result.body.error.code).toBe('INVALID_CREDENTIALS');
  const [endpoint, options] = verify.mock.calls[0]!;
  expect(endpoint).toBe('https://api.hcaptcha.com/siteverify');
  expect(options.body.get('sitekey')).toBe('fallback-site-key');
});

it('fails closed without a configured provider', async () => {
  vi.stubEnv('TURNSTILE_SITE_KEY', '');
  vi.stubEnv('TURNSTILE_SECRET_KEY', '');
  vi.stubEnv('HCAPTCHA_SECRET_KEY', '');
  const { app } = await import('../src/app.js');
  await request(app).get('/api/v1/auth/captcha').expect(200, { data: null });
  const result = await request(app).post('/api/v1/auth/register').send({ captchaToken: 'fixture-token' }).expect(503);
  expect(result.body.error.code).toBe('CAPTCHA_UNAVAILABLE');
  expect(verify).not.toHaveBeenCalled();
});

it('returns the Turnstile site key while refusing to verify without its secret', async () => {
  vi.stubEnv('TURNSTILE_SECRET_KEY', ' ');
  const { app } = await import('../src/app.js');
  await request(app).get('/api/v1/auth/captcha').expect(200, {
    data: { provider: 'turnstile', siteKey: 'fixture-site-key' },
  });
  await request(app).post('/api/v1/auth/login').send({ captchaToken: 'fixture-token' }).expect(503);
  expect(verify).not.toHaveBeenCalled();
});

it('verifies tokens from a frontend fallback key when the server has only the secret', async () => {
  vi.stubEnv('TURNSTILE_SITE_KEY', ' ');
  vi.stubEnv('HCAPTCHA_SECRET_KEY', '');
  const { app } = await import('../src/app.js');
  const config = await request(app).get('/api/v1/auth/captcha').expect(200, { data: null });
  expect(config.headers['content-security-policy']).toContain('https://challenges.cloudflare.com');
  verify.mockResolvedValueOnce(Response.json({ success: false }));
  await request(app).post('/api/v1/auth/register').send({ captchaToken: 'fixture-token' }).expect(400);
  const [endpoint, options] = verify.mock.calls[0]!;
  expect(endpoint).toBe(url);
  expect(options.body.get('secret')).toBe('fixture-secret');
});
