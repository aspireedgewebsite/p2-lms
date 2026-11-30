BEGIN;

ALTER TABLE "Course" DROP COLUMN "certificateTemplateId";
DROP TABLE "CertificateTemplate";

COMMIT;
