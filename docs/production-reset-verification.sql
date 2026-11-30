-- Read-only. Use the exact same target IDs as in the cleanup.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
-- Edit the reviewed IDs in this JSON once per file. Empty arrays select nothing.
SET LOCAL aspireedge.cleanup_manifest = $manifest$
{
  "main_admin_id": "",
  "student_user_ids": [],
  "test_admin_user_ids": [],
  "course_ids": [],
  "order_ids": [],
  "independently_confirmed_test_financial_order_ids": [],
  "certificate_ids": [],
  "email_job_ids": [],
  "invitation_ids": [],
  "question_bank_ids": [],
  "audit_log_ids": []
}
$manifest$;
WITH cfg AS (
SELECT *
FROM jsonb_to_record(current_setting('aspireedge.cleanup_manifest')::jsonb) AS manifest(
  main_admin_id text,
  student_user_ids text[],
  test_admin_user_ids text[],
  course_ids text[],
  order_ids text[],
  independently_confirmed_test_financial_order_ids text[],
  certificate_ids text[],
  email_job_ids text[],
  invitation_ids text[],
  question_bank_ids text[],
  audit_log_ids text[]
)
),
test_users AS (
  SELECT u.* FROM public."User" u CROSS JOIN cfg
  WHERE u.id <> cfg.main_admin_id
    AND ((u.id = ANY(cfg.student_user_ids) AND u."platformRole" = 'USER')
      OR (u.id = ANY(cfg.test_admin_user_ids) AND u."platformRole" = 'SUPER_ADMIN'))
),
test_courses AS (
  SELECT c.id FROM public."Course" c CROSS JOIN cfg
  WHERE c.id = ANY(cfg.course_ids) AND c."tenantId" IS NULL
),
test_orders AS (
  SELECT o.* FROM public."CourseOrder" o CROSS JOIN cfg WHERE o.id = ANY(cfg.order_ids)
),
test_certificates AS (
  SELECT c.id FROM public."Certificate" c CROSS JOIN cfg
  WHERE c.id = ANY(cfg.certificate_ids) OR c."userId" IN (SELECT id FROM test_users)
),
test_enrollments AS (
  SELECT e.id FROM public."DirectEnrollment" e WHERE e."userId" IN (SELECT id FROM test_users)
),
test_lessons AS (SELECT id FROM public."Lesson" WHERE "courseId" IN (SELECT id FROM test_courses)),
test_quizzes AS (SELECT id FROM public."Quiz" WHERE "courseId" IN (SELECT id FROM test_courses)),
test_assignments AS (SELECT id FROM public."Assignment" WHERE "courseId" IN (SELECT id FROM test_courses)),
test_submissions AS (
  SELECT id FROM public."AssignmentSubmission" WHERE "userId" IN (SELECT id FROM test_users)
),
test_emails AS (
  SELECT e.id FROM public."EmailJob" e CROSS JOIN cfg
  WHERE e."certificateId" IN (SELECT id FROM test_certificates)
     OR (e."certificateId" IS NULL AND NOT EXISTS (
       SELECT 1 FROM public."User" u
       WHERE lower(u.email) = lower(e.recipient) AND u.id NOT IN (SELECT id FROM test_users)
     ) AND (e.id = ANY(cfg.email_job_ids) OR EXISTS (
       SELECT 1 FROM test_users u WHERE lower(u.email) = lower(e.recipient)
     )))
),
test_invites AS (
  SELECT i.id FROM public."Invitation" i CROSS JOIN cfg
  WHERE i.id = ANY(cfg.invitation_ids)
    AND NOT EXISTS (
      SELECT 1 FROM public."User" u
      WHERE lower(u.email) = lower(i.email) AND u.id NOT IN (SELECT id FROM test_users)
    )
),
test_audits AS (
  SELECT a.id FROM public."AuditLog" a CROSS JOIN cfg
  WHERE a.id = ANY(cfg.audit_log_ids)
    AND a."actorId" <> cfg.main_admin_id AND a."entityId" <> cfg.main_admin_id
    AND (
      (a."entityType" = 'CourseOrder' AND a."entityId" IN (SELECT id FROM test_orders))
      OR (a."entityType" <> 'CourseOrder' AND a.action !~* '(payment|razorpay|order|refund|financ)')
    )
),
plan (table_name, key1, key2) AS (
  SELECT 'EmailJob', "id", NULL::text FROM (SELECT id FROM test_emails) selected
  UNION ALL
  SELECT 'AssignmentReview', "id", NULL::text FROM (SELECT id FROM public."AssignmentReview" WHERE "submissionId" IN (SELECT id FROM test_submissions)) selected
  UNION ALL
  SELECT 'AssignmentSubmission', "id", NULL::text FROM (SELECT id FROM test_submissions) selected
  UNION ALL
  SELECT 'QuizAssignment', "quizId", "userId" FROM (SELECT "quizId", "userId" FROM public."QuizAssignment" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'QuizAttempt', "id", NULL::text FROM (SELECT id FROM public."QuizAttempt" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'CertificateRequest', "enrollmentId", NULL::text FROM (SELECT "enrollmentId" FROM public."CertificateRequest" WHERE "enrollmentId" IN (SELECT id FROM test_enrollments)) selected
  UNION ALL
  SELECT 'LessonProgress', "id", NULL::text FROM (SELECT id FROM public."LessonProgress" WHERE "enrollmentId" IN (SELECT id FROM test_enrollments)) selected
  UNION ALL
  SELECT 'CourseOrder', "id", NULL::text FROM (SELECT id FROM test_orders) selected
  UNION ALL
  SELECT 'Certificate', "id", NULL::text FROM (SELECT id FROM test_certificates) selected
  UNION ALL
  SELECT 'DirectEnrollment', "id", NULL::text FROM (SELECT id FROM test_enrollments) selected
  UNION ALL
  SELECT 'LessonResource', "id", NULL::text FROM (SELECT id FROM public."LessonResource" WHERE "lessonId" IN (SELECT id FROM test_lessons)) selected
  UNION ALL
  SELECT 'Lesson', "id", NULL::text FROM (SELECT id FROM test_lessons) selected
  UNION ALL
  SELECT 'CourseModule', "id", NULL::text FROM (SELECT id FROM public."CourseModule" WHERE "courseId" IN (SELECT id FROM test_courses)) selected
  UNION ALL
  SELECT 'Quiz', "id", NULL::text FROM (SELECT id FROM test_quizzes) selected
  UNION ALL
  SELECT 'Assignment', "id", NULL::text FROM (SELECT id FROM test_assignments) selected
  UNION ALL
  SELECT 'Course', "id", NULL::text FROM (SELECT id FROM test_courses) selected
  UNION ALL
  SELECT 'QuestionBankItem', "id", NULL::text FROM (SELECT q.id FROM public."QuestionBankItem" q CROSS JOIN cfg WHERE q.id = ANY(cfg.question_bank_ids)) selected
  UNION ALL
  SELECT 'Invitation', "id", NULL::text FROM (SELECT id FROM test_invites) selected
  UNION ALL
  SELECT 'AuditLog', "id", NULL::text FROM (SELECT id FROM test_audits) selected
  UNION ALL
  SELECT 'StudentAccount', "id", NULL::text FROM (SELECT id FROM public."StudentAccount" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'Student', "id", NULL::text FROM (SELECT id FROM public."Student" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'Trainer', "id", NULL::text FROM (SELECT id FROM public."Trainer" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'TenantMembership', "id", NULL::text FROM (SELECT id FROM public."TenantMembership" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'Session', "id", NULL::text FROM (SELECT id FROM public."Session" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'AccountToken', "id", NULL::text FROM (SELECT id FROM public."AccountToken" WHERE "userId" IN (SELECT id FROM test_users)) selected
  UNION ALL
  SELECT 'User', "id", NULL::text FROM (SELECT id FROM test_users) selected
),
model_names (table_name) AS (SELECT unnest(ARRAY['EmailJob', 'AssignmentReview', 'AssignmentSubmission', 'QuizAssignment', 'QuizAttempt', 'CertificateRequest', 'LessonProgress', 'CourseOrder', 'Certificate', 'DirectEnrollment', 'LessonResource', 'Lesson', 'CourseModule', 'Quiz', 'Assignment', 'Course', 'QuestionBankItem', 'Invitation', 'AuditLog', 'StudentAccount', 'Student', 'Trainer', 'TenantMembership', 'Session', 'AccountToken', 'User']::text[])),
planned_counts AS (
  SELECT jsonb_object_agg(n.table_name, (SELECT count(*) FROM plan p WHERE p.table_name = n.table_name)) AS counts
  FROM model_names n
)
SELECT current_database() AS database_name,
       to_regclass('public._prisma_migrations') IS NOT NULL AS has_prisma_migration_history,
       EXISTS (SELECT 1 FROM public."User" u WHERE u.id = cfg.main_admin_id
               AND u."platformRole" = 'SUPER_ADMIN' AND nullif(u."passwordHash", '') IS NOT NULL) AS admin_login_record_present,
       ARRAY(SELECT unnest(enum_range(NULL::public."CourseTrack"))::text) AS course_tracks,
       planned_counts.counts AS remaining_target_counts
FROM cfg CROSS JOIN planned_counts;

-- Compare to the baseline totals from the preview. Protected application/tenant tables are listed too.
SELECT 'AccountToken' AS model, count(*) AS rows FROM public."AccountToken"
UNION ALL
SELECT 'Assignment' AS model, count(*) AS rows FROM public."Assignment"
UNION ALL
SELECT 'AssignmentReview' AS model, count(*) AS rows FROM public."AssignmentReview"
UNION ALL
SELECT 'AssignmentSubmission' AS model, count(*) AS rows FROM public."AssignmentSubmission"
UNION ALL
SELECT 'AuditLog' AS model, count(*) AS rows FROM public."AuditLog"
UNION ALL
SELECT 'Batch' AS model, count(*) AS rows FROM public."Batch"
UNION ALL
SELECT 'Certificate' AS model, count(*) AS rows FROM public."Certificate"
UNION ALL
SELECT 'CertificateRequest' AS model, count(*) AS rows FROM public."CertificateRequest"
UNION ALL
SELECT 'Course' AS model, count(*) AS rows FROM public."Course"
UNION ALL
SELECT 'CourseModule' AS model, count(*) AS rows FROM public."CourseModule"
UNION ALL
SELECT 'CourseOrder' AS model, count(*) AS rows FROM public."CourseOrder"
UNION ALL
SELECT 'DirectEnrollment' AS model, count(*) AS rows FROM public."DirectEnrollment"
UNION ALL
SELECT 'EmailJob' AS model, count(*) AS rows FROM public."EmailJob"
UNION ALL
SELECT 'Internship' AS model, count(*) AS rows FROM public."Internship"
UNION ALL
SELECT 'Invitation' AS model, count(*) AS rows FROM public."Invitation"
UNION ALL
SELECT 'Lesson' AS model, count(*) AS rows FROM public."Lesson"
UNION ALL
SELECT 'LessonProgress' AS model, count(*) AS rows FROM public."LessonProgress"
UNION ALL
SELECT 'LessonResource' AS model, count(*) AS rows FROM public."LessonResource"
UNION ALL
SELECT 'QuestionBankItem' AS model, count(*) AS rows FROM public."QuestionBankItem"
UNION ALL
SELECT 'Quiz' AS model, count(*) AS rows FROM public."Quiz"
UNION ALL
SELECT 'QuizAssignment' AS model, count(*) AS rows FROM public."QuizAssignment"
UNION ALL
SELECT 'QuizAttempt' AS model, count(*) AS rows FROM public."QuizAttempt"
UNION ALL
SELECT 'Session' AS model, count(*) AS rows FROM public."Session"
UNION ALL
SELECT 'Student' AS model, count(*) AS rows FROM public."Student"
UNION ALL
SELECT 'StudentAccount' AS model, count(*) AS rows FROM public."StudentAccount"
UNION ALL
SELECT 'Subscription' AS model, count(*) AS rows FROM public."Subscription"
UNION ALL
SELECT 'SubscriptionPlan' AS model, count(*) AS rows FROM public."SubscriptionPlan"
UNION ALL
SELECT 'Tenant' AS model, count(*) AS rows FROM public."Tenant"
UNION ALL
SELECT 'TenantMembership' AS model, count(*) AS rows FROM public."TenantMembership"
UNION ALL
SELECT 'Trainer' AS model, count(*) AS rows FROM public."Trainer"
UNION ALL
SELECT 'User' AS model, count(*) AS rows FROM public."User"
ORDER BY model;

-- Confirm all explicit IDs are gone, including targets filtered out if the wrong role/flags are used.
WITH cfg AS (
SELECT *
FROM jsonb_to_record(current_setting('aspireedge.cleanup_manifest')::jsonb) AS manifest(
  main_admin_id text,
  student_user_ids text[],
  test_admin_user_ids text[],
  course_ids text[],
  order_ids text[],
  independently_confirmed_test_financial_order_ids text[],
  certificate_ids text[],
  email_job_ids text[],
  invitation_ids text[],
  question_bank_ids text[],
  audit_log_ids text[]
)
)
SELECT kind, ids_still_present FROM (
  SELECT 'User' AS kind, count(*) AS ids_still_present FROM public."User" u CROSS JOIN cfg WHERE u.id = ANY(cfg.student_user_ids || cfg.test_admin_user_ids)
  UNION ALL SELECT 'Course', count(*) FROM public."Course" c CROSS JOIN cfg WHERE c.id = ANY(cfg.course_ids)
  UNION ALL SELECT 'CourseOrder', count(*) FROM public."CourseOrder" o CROSS JOIN cfg WHERE o.id = ANY(cfg.order_ids)
  UNION ALL SELECT 'Certificate', count(*) FROM public."Certificate" c CROSS JOIN cfg WHERE c.id = ANY(cfg.certificate_ids)
  UNION ALL SELECT 'EmailJob', count(*) FROM public."EmailJob" e CROSS JOIN cfg WHERE e.id = ANY(cfg.email_job_ids)
  UNION ALL SELECT 'Invitation', count(*) FROM public."Invitation" i CROSS JOIN cfg WHERE i.id = ANY(cfg.invitation_ids)
  UNION ALL SELECT 'QuestionBankItem', count(*) FROM public."QuestionBankItem" q CROSS JOIN cfg WHERE q.id = ANY(cfg.question_bank_ids)
  UNION ALL SELECT 'AuditLog', count(*) FROM public."AuditLog" a CROSS JOIN cfg WHERE a.id = ANY(cfg.audit_log_ids)
) verification
ORDER BY kind;
COMMIT;
