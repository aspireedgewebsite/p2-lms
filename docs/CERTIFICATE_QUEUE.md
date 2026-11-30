# Certificate email queue diagnostics

The API inserts an `EmailJob` in the same transaction that creates the certificate. The optional unique `EmailJob.certificateId` points to `Certificate.id` with delete cascading from the certificate to the job. Ordinary account mail has a null `certificateId`. `CertificateRequest` is keyed by its enrollment and is used by the application and approval routes. The email worker does not query requests.

The worker runs these Prisma operations:

1. `emailJob.findMany` selects up to ten due jobs with a certificate, no delivery timestamp and attempts remaining. The relation filter requires an unrevoked certificate. The query loads the PDF snapshot and optional course track and duration.
2. `emailJob.updateMany` claims each job if its previous attempt count still matches, or marks an expired retry as failed.
3. `emailJob.count` rechecks the claim and certificate revocation after rendering, immediately before sending the PDF.
4. `emailJob.updateMany` records provider acceptance, marks a permanent failure, or backs off on service-wide configuration errors without consuming the blocked attempt.

The stage, allowlisted Prisma code and schema metadata, and limited application stack positions are logged. Raw exceptions, Prisma query text, log paths, certificates, email addresses, mail contents and provider responses are excluded. `P2021` indicates a missing table, `P2022` a missing column, and `P1000` or `P1001` a database access problem. A failure in the initial query happens before building a PDF or calling Resend. `Email sent` means the provider accepted submission. It does not confirm inbox delivery.

The queue uses a unique job per certificate, a conditional database claim, and a stable Resend idempotency key. A job with a previous attempt stops automatically after 23 hours from creation to stay within Resend's 24-hour deduplication window. A previously unsent job can still make its first attempt after that window. Check provider history before manually retrying an old job whose delivery is uncertain. Permanent provider rejections and idempotency payload conflicts are terminal. Network errors, rate limits and temporary provider errors use bounded backoff. Database failures pause polling with exponential backoff.

## Check the live environment

- Confirm the live Neon branch using the hostname in Render's database configuration. Run only the first two read-only queries from [the schema review SQL](certificate-queue-schema-review.sql) first. If the existing schema is managed manually, review the transaction separately against those results and a backup before applying it. The transaction keeps old certificate template records and does not alter migration history. Investigate a missing prerequisite table or a partially applied migration before running it.
- On Render, confirm `RESEND_API_KEY` is set and that `EMAIL_FROM` uses an authorized, verified Resend domain. Confirm `WEB_ORIGIN` is the public HTTPS site. Keep credential values out of logs and screenshots.
- Confirm the service can read the private file referenced by `CERTIFICATE_SIGNATURE_STAMP_PATH`. A binary PNG can be supplied by a private mounted file. For Render's plaintext secret files, encode the PNG as Base64, save it as a secret file named `director-signature-stamp.b64`, and set `CERTIFICATE_SIGNATURE_STAMP_PATH=/etc/secrets/director-signature-stamp.b64`. Keep the Base64 text private. The PDF renderer decodes it in memory.
- From the running Render service shell, this prints availability only, without revealing paths or secrets:

  ```bash
  node -e 'const fs=require("node:fs"); const path=process.env.CERTIFICATE_SIGNATURE_STAMP_PATH; let readable=false; try { if(path){fs.accessSync(path,fs.constants.R_OK);readable=true} } catch {} console.log({resendKeyConfigured:!!process.env.RESEND_API_KEY?.trim(),emailFromConfigured:!!process.env.EMAIL_FROM?.trim(),stampReadable:readable})'
  ```

The queue SQL maps to the certificate request, direct certificate, and email migrations. The older template-removal migration is deliberately excluded from the manual SQL because unused legacy settings need not be deleted to restore certificate operation.
