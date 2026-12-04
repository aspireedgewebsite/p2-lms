import 'dotenv/config';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { deliverCertificateEmails } from './lib/certificate-mail.js';
import { safeErrorDetails } from './lib/safe-error-log.js';
import { turnstileSiteKey } from './lib/captcha.js';

if (!turnstileSiteKey()) {
  console.warn('WARNING: TURNSTILE_SITE_KEY not set — captcha will be unavailable');
}

const port = Number(process.env.PORT) || 4000;
const server = app.listen(port, () => console.log(`Aspireedge API listening on http://localhost:${port}`));
let emailBatch: Promise<void> | undefined;
let consecutiveFailures = 0;
let nextPollAt = 0;
function pollCertificateEmails() {
  if (emailBatch || Date.now() < nextPollAt) return;
  emailBatch = deliverCertificateEmails()
    .then(() => { consecutiveFailures = 0; })
    .catch(error => {
      const retryInSeconds = Math.min(900, 30 * 2 ** Math.min(consecutiveFailures++, 5));
      nextPollAt = Date.now() + retryInSeconds * 1000;
      console.error('[CERTIFICATE_MAIL] Queue paused after failure.', { retryInSeconds, ...safeErrorDetails(error) });
    })
    .finally(() => { emailBatch = undefined; });
}
const emailTimer = setInterval(pollCertificateEmails, 15_000);
emailTimer.unref();
pollCertificateEmails();
const shutdown = () => {
  clearInterval(emailTimer);
  server.close(() => {
    void Promise.resolve(emailBatch).then(() => prisma.$disconnect()).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
