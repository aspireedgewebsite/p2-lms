import { createHmac, timingSafeEqual } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const stepMs = 30_000;

function decodeSecret(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Z2-7]{32}$/.test(value)) return;
  const bytes = Buffer.alloc(20);
  let bits = 0;
  let accumulator = 0;
  let index = 0;
  for (const char of value) {
    accumulator = (accumulator << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (accumulator >> bits) & 255;
    }
  }
  return bytes;
}

export function adminTotpSecret(email: string) {
  try {
    const secrets: unknown = JSON.parse(process.env.ADMIN_TOTP_SECRETS ?? '{}');
    if (secrets && typeof secrets === 'object' && Object.hasOwn(secrets, email)) {
      return decodeSecret((secrets as Record<string, unknown>)[email]);
    }
  } catch {
    // Missing or invalid server configuration never permits admin sign-in.
  }
}

export function matchingTotpStep(secret: Buffer, code: string, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / stepMs);
  const supplied = Buffer.from(code);
  const counter = Buffer.alloc(8);
  for (const step of [current, current - 1, current + 1]) {
    if (step < 0) continue;
    counter.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', secret).update(counter).digest();
    const offset = digest[digest.length - 1]! & 15;
    const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
    if (timingSafeEqual(supplied, Buffer.from(String(value).padStart(6, '0')))) return new Date(step * stepMs);
  }
  return null;
}
