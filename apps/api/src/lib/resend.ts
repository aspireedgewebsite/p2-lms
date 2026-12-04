import { z } from 'zod';

export const emailBrandName = 'Aspireedge Learning';
export const emailSignature = 'Aspireedge Learning | A unit of Aspireedge Private Limited';
const defaultAddress = 'noreply@aspireedgegroup.com';
const responseSchema = z.object({ id: z.string().uuid() });

export function resendConfig() {
  const key = process.env.RESEND_API_KEY?.trim();
  const configuredFrom = process.env.EMAIL_FROM?.trim() || defaultAddress;
  const address = configuredFrom.match(/<([^<>]+)>$/)?.[1]?.trim() ?? configuredFrom;
  const from = emailBrandName + ' <' + address + '>';
  return key ? { key, from } : null;
}

export type ResendConfig = NonNullable<ReturnType<typeof resendConfig>>;

export async function sendResendEmail(
  config: ResendConfig,
  message: { to: string; subject: string; text: string; html?: string; attachments?: { filename: string; content: string }[] },
  idempotencyKey?: string,
) {
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json', ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }) },
      body: JSON.stringify({ ...message, to: [message.to], from: config.from }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const body: unknown = response.status === 409 ? await response.json().catch(() => null) : null;
      const idempotencyConflict = typeof body === 'object' && body !== null
        && 'name' in body && body.name === 'invalid_idempotent_request';
      return { ok: false as const, providerStatus: response.status, code: idempotencyConflict ? 'RESEND_IDEMPOTENCY_CONFLICT' : 'RESEND_REJECTED' };
    }
    const result = responseSchema.safeParse(await response.json());
    if (!result.success) return { ok: false as const, code: 'RESEND_INVALID_RESPONSE' };
    return { ok: true as const, id: result.data.id };
  } catch {
    return { ok: false as const, code: 'RESEND_CONNECTION_FAILED' };
  }
}
