CREATE TABLE "CertificateRequest" (
    "enrollmentId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    CONSTRAINT "CertificateRequest_pkey" PRIMARY KEY ("enrollmentId"),
    CONSTRAINT "CertificateRequest_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "DirectEnrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
