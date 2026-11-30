import 'dotenv/config';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { deliverCertificateEmails } from './lib/certificate-mail.js';
const port = Number(process.env.PORT) || 4000;
const server = app.listen(port, () => console.log(`Aspireedge API listening on http://localhost:${port}`));
let emailBatch: Promise<void> | undefined;
function pollCertificateEmails() {
  if (emailBatch) return;
  emailBatch = deliverCertificateEmails()
    .catch(() => console.error('[CERTIFICATE_MAIL] Queue processing failed.'))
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
