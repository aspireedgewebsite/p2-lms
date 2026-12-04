# Account operations and API

Run commands from the Aspireedge Learning project root.

Admin sign-in requires a password, an already verified email address, and a six-digit authenticator code. Before deploying to staging, apply the admin TOTP migration and set `ADMIN_TOTP_SECRETS` in the server secret store to a JSON object keyed by the verified, lowercase admin email. Use a separately generated 160-bit secret for each entry, encoded as 32 uppercase Base32 characters. Enrol the same secret in that admin's authenticator with six digits, SHA-1 and a 30-second period. Keep the secrets out of source control and client environment variables. Every administrator needs an entry before deployment.

For an unverified admin, the first sign-in verifies the mailbox using the existing email code flow before the authenticator challenge. Configure `EMAIL_OTP_SECRET` and the staging Resend sender to support this step. Previous admin sessions require a fresh sign-in.

## CAPTCHA and authentication limits

Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` in the Render web service for a standalone Turnstile widget. Alternatively set `HCAPTCHA_SITE_KEY` and `HCAPTCHA_SECRET_KEY`. The app prefers the configured Turnstile site key. Without it, an available hCaptcha pair takes precedence over the Vite fallback. Only set `VITE_TURNSTILE_SITE_KEY` on the frontend as a fallback. Turnstile verification always requires its server-side secret. Only the site key is exposed to the browser. Configure the widget for the frontend hostname in `WEB_ORIGIN` and use separate credentials on staging and production. Login and registration require a successful verification on every submission, including submissions with an admin code. Without a configured provider the forms stay locked.

| Setting | Default | Scope |
| --- | --- | --- |
| `AUTH_RATE_WINDOW_SECONDS` | 900 | Window shared by all the following limits |
| `AUTH_LOGIN_IP_LIMIT` | 10 | Failed logins per client IP |
| `AUTH_REGISTER_IP_LIMIT` | 8 | Registration requests per client IP |
| `AUTH_VERIFY_OTP_IP_LIMIT` | 10 | Email code verification requests per client IP |
| `AUTH_RESEND_OTP_IP_LIMIT` | 5 | Email code resend requests per client IP |
| `AUTH_FORGOT_PASSWORD_IP_LIMIT` | 5 | Password reset requests per client IP |
| `AUTH_ACCOUNT_FAILURE_LIMIT` | 5 | Failed attempts per normalized email for login and email verification, counted separately |

The production API trusts one Render proxy hop and uses Express's resolved client IP. Counters live in each API process and reset on restart. The app's CSP adds only the configured CAPTCHA provider's widget sources.

## Checks

- `npm run typecheck`
- `npm run lint`
- `npm run test`
- `npm run test:accounts` — requires the local Docker PostgreSQL service. Creates `aspireedge_accounts_validation`, restores a snapshot, applies pending migrations only there, runs HTTP/persistence tests, and removes only the database it created. Refuses to overwrite an existing validation database.
- `npm run build`

## Admin recovery

Configure the existing admin email and a 12–128 character password privately in `apps/api/.env` using SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD. Never paste them into chat, shell arguments, logs or source control.

Run `npm run admin:reset-password -- --confirm` only when a reset is intended. It preserves the account and relationships, uses Argon2, revokes all sessions and unused reset links, and writes an audit event. It fails for absent/non-admin accounts and never promotes a student. The seed command intentionally does not change an existing password.

## Local email

Run `npm run mail:deliver`. Messages are written into `apps/api/.local-mail/` with private directory/file permissions. Open the relevant text file locally to use the link; do not share links or mailbox contents. Links carry tokens in a URL fragment and the recovery UI clears that fragment after loading. Each link expires after 30 minutes. No external mail is sent. The worker refuses NODE_ENV=production.

Registration queues verification mail. Existing users can request verification from Profile & security. Password reset is available from the login screen. Changing a password signs the user out everywhere.

## Account API

Base: `/api/v1`. All authenticated writes require the session cookie and X-CSRF-Token from `/auth/me`. Origin checks apply to writes.

| Method | Path | Input/behavior |
|---|---|---|
| POST | /auth/register | name, email, optional phone, password, confirmPassword; rejects extra privileged fields |
| POST | /auth/login | email, password; issues session cookie |
| GET | /auth/me | Current authenticated account and CSRF token |
| POST | /auth/logout | Invalidates current session |
| GET | /account/profile | Safe profile fields only |
| PATCH | /account/profile | name, optional phone; cannot change role/email |
| POST | /account/change-password | currentPassword, password; revokes sessions |
| POST | /account/forgot-password | email; generic response regardless of existence |
| POST | /account/reset-password | token, password; single-use token |
| POST | /account/verification-email | Authenticated resend request |
| POST | /account/verify-email | token; marks email verified |
| PATCH | /academy/admin/students/:id | Admin-only ACTIVE/DISABLED status; audited and sessions revoked when disabled |

## Migration safety

Backup before every migration. Never use migrate reset. The account migration adds nullable emailVerifiedAt plus AccountToken/EmailJob tables; it removes no existing table or column. The original migration source is missing, so do not use migrate dev or deploy onto an empty database until history is reconciled.

This is a local development setup, not an approved production deployment. See KNOWN_ISSUES.md.

## Local course files

The course builder accepts MP4 and WebM videos up to 500 MB per file and PDF or PowerPoint files up to 50 MB. Videos are ordered directly within the course. Attach multiple files under the relevant lesson. `POST /api/v1/media/courses/:courseId` is admin-only, CSRF protected and checks the file signature. Use the file MIME type as Content-Type and raw bytes as the request body. It returns a URL to attach to the lesson. The adapter also accepts PNG/JPEG through the API; thumbnail upload UI is not complete.

`GET /api/v1/media/:id` checks the owning course, attachment to a lesson, preview status, student session and active enrollment before serving bytes. It supports Express byte ranges for video and disables cache storage. Files are stored in `apps/api/.local-storage/`, outside the public web directory. Metadata and content have private filesystem permissions. Never serve this directory statically. API_ORIGIN defaults to http://localhost:4000; configure it consistently before uploading files. Local uploads are disabled in production.
