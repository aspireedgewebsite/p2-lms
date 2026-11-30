BEGIN;
ALTER TABLE "EmailJob" ADD COLUMN "certificateId" TEXT,
    ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "EmailJob_certificateId_key" ON "EmailJob"("certificateId");
ALTER TABLE "EmailJob" ADD CONSTRAINT "EmailJob_certificateId_fkey"
    FOREIGN KEY ("certificateId") REFERENCES "Certificate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
