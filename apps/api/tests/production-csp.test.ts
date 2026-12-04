import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

it.each([undefined, 'https://s3.us-east-005.backblazeb2.com'])(
  'serves one enforced production policy for Standard Checkout with B2 endpoint %s',
  async (storageOrigin) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('B2_S3_ENDPOINT', storageOrigin);
    vi.resetModules();
    const { app } = await import('../src/app.js');
    const response = await request(app).get('/health').expect(200);

    const rawHeaders = (response.res as { rawHeaders: string[] }).rawHeaders;
    const headerNames = rawHeaders.filter((_, index) => index % 2 === 0);
    expect(headerNames.filter(name => name.toLowerCase() === 'content-security-policy')).toHaveLength(1);
    const header: string = response.headers['content-security-policy'];
    expect(typeof header).toBe('string');
    expect(header).not.toContain(',');
    const rules = header.split(';').map(rule => rule.trim().split(/\s+/));
    const directives = new Map(rules.map(([name, ...sources]) => [name, sources]));
    expect(directives.size).toBe(rules.length);

    const checkoutScripts = [
      "'self'", 'https://checkout.razorpay.com',
      'https://cdn.razorpay.com/static/cx/razorpay-risk-detection/bundle.js',
    ];
    expect(directives.get('script-src')).toEqual(checkoutScripts);
    expect(directives.get('script-src-elem')).toEqual(checkoutScripts);
    expect(directives.get('style-src')).toEqual(["'self'"]);
    expect(directives.get('font-src')).toEqual(["'self'"]);
    expect(response.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com")');
    expect(directives.get('frame-src')).toEqual(["'self'", 'https://api.razorpay.com']);
    expect(directives.get('connect-src')).toEqual([
      "'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com',
      'https://lumberjack-metrics.razorpay.com', ...(storageOrigin ? [storageOrigin] : []),
    ]);
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', ...(storageOrigin ? [storageOrigin] : [])]);
    expect(directives.get('media-src')).toEqual(storageOrigin ? ["'self'", storageOrigin] : undefined);
    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('script-src-attr')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'self'"]);
  },
);
