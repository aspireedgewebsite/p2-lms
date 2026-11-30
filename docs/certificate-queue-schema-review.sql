-- Manual review only. Confirm the target branch/database and take a backup.
-- Run the following read-only checks separately before considering the transaction.
SELECT current_database() AS database_name,
       to_regclass('public._prisma_migrations') AS migration_history,
       to_regclass('public."EmailJob"') AS email_job,
       to_regclass('public."Certificate"') AS certificate,
       to_regclass('public."CertificateRequest"') AS certificate_request,
       to_regclass('public."DirectEnrollment"') AS direct_enrollment;

SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('EmailJob', 'Certificate', 'CertificateRequest', 'DirectEnrollment')
ORDER BY table_name, ordinal_position;

-- Review the following transaction against the confirmed live schema.
-- It preserves the legacy template table and settings and does not change migration history.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public."CertificateRequest" (
    "enrollmentId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    CONSTRAINT "CertificateRequest_pkey" PRIMARY KEY ("enrollmentId"),
    CONSTRAINT "CertificateRequest_enrollmentId_fkey"
      FOREIGN KEY ("enrollmentId") REFERENCES public."DirectEnrollment"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

ALTER TABLE public."Certificate" ALTER COLUMN "courseId" DROP NOT NULL;
ALTER TABLE public."EmailJob"
    ADD COLUMN IF NOT EXISTS "certificateId" TEXT,
    ADD COLUMN IF NOT EXISTS "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "EmailJob_certificateId_key"
    ON public."EmailJob"("certificateId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public."EmailJob"'::regclass
      AND conname = 'EmailJob_certificateId_fkey'
  ) THEN
    ALTER TABLE public."EmailJob"
      ADD CONSTRAINT "EmailJob_certificateId_fkey"
      FOREIGN KEY ("certificateId") REFERENCES public."Certificate"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END;
$$;

COMMIT;
