-- Read-only. Enter reviewed PRIMARY KEY IDs, not names, emails, or status filters.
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
SELECT current_database() AS database_name, current_schema() AS schema_name,
       to_regclass('public._prisma_migrations') IS NOT NULL AS has_prisma_migration_history;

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
checks (check_name, blockers) AS (
  SELECT 'manifest contains a missing or blank ID or array', count(*) FROM cfg
  WHERE num_nulls(main_admin_id, student_user_ids, test_admin_user_ids, course_ids,
          order_ids, independently_confirmed_test_financial_order_ids, certificate_ids,
          email_job_ids, invitation_ids, question_bank_ids, audit_log_ids) > 0
     OR EXISTS (
       SELECT 1 FROM unnest(student_user_ids || test_admin_user_ids || course_ids || order_ids
         || independently_confirmed_test_financial_order_ids || certificate_ids || email_job_ids
         || invitation_ids || question_bank_ids || audit_log_ids) AS ids(id)
       WHERE id IS NULL OR btrim(id) = ''
     )
  UNION ALL
  SELECT 'main administrator missing, not a super admin, or missing password', count(*) FROM cfg
  WHERE NOT EXISTS (
    SELECT 1 FROM public."User" u WHERE u.id = cfg.main_admin_id
      AND u."platformRole" = 'SUPER_ADMIN' AND nullif(u."passwordHash", '') IS NOT NULL
  )
  UNION ALL
  SELECT 'main administrator explicitly targeted', count(*) FROM cfg
  WHERE main_admin_id = ANY(student_user_ids || test_admin_user_ids)
  UNION ALL
  SELECT 'unmatched or wrong-role user ID', count(*) FROM cfg,
    LATERAL (SELECT DISTINCT unnest(student_user_ids || test_admin_user_ids) AS id) requested
  WHERE requested.id NOT IN (SELECT id FROM test_users)
     OR (requested.id = ANY(student_user_ids) AND requested.id = ANY(test_admin_user_ids))
  UNION ALL
  SELECT 'unmatched or tenant-owned course ID', count(*) FROM cfg,
    LATERAL (SELECT DISTINCT unnest(course_ids) AS id) requested WHERE requested.id NOT IN (SELECT id FROM test_courses)
  UNION ALL
  SELECT 'unmatched explicit order, certificate, job, invite, audit, or question ID', count(*) FROM (
    SELECT 'CourseOrder' AS t, unnest(order_ids) AS id FROM cfg
    UNION ALL SELECT 'Certificate', unnest(certificate_ids) FROM cfg
    UNION ALL SELECT 'EmailJob', unnest(email_job_ids) FROM cfg
    UNION ALL SELECT 'Invitation', unnest(invitation_ids) FROM cfg
    UNION ALL SELECT 'AuditLog', unnest(audit_log_ids) FROM cfg
    UNION ALL SELECT 'QuestionBankItem', unnest(question_bank_ids) FROM cfg
  ) requested WHERE NOT EXISTS (SELECT 1 FROM plan p WHERE p.table_name = requested.t AND p.key1 = requested.id)
  UNION ALL
  SELECT 'all targets empty', CASE WHEN EXISTS (SELECT 1 FROM plan) THEN 0 ELSE 1 END
  UNION ALL
  SELECT 'linked orders omitted from the explicit order list', count(*) FROM public."CourseOrder" o
  WHERE (o."userId" IN (SELECT id FROM test_users) OR o."courseId" IN (SELECT id FROM test_courses))
    AND o.id NOT IN (SELECT id FROM test_orders)
  UNION ALL
  SELECT 'paid or provider/reference-linked orders without independent test confirmation', count(*)
  FROM test_orders o CROSS JOIN cfg
  WHERE (o.status = 'PAID' OR o."razorpayOrderId" IS NOT NULL OR o."razorpayPaymentId" IS NOT NULL
         OR nullif(btrim(o."paymentReference"), '') IS NOT NULL)
    AND NOT (o.id = ANY(cfg.independently_confirmed_test_financial_order_ids))
  UNION ALL
  SELECT 'financial confirmation ID outside explicit order list', count(*) FROM cfg,
    LATERAL (SELECT DISTINCT unnest(independently_confirmed_test_financial_order_ids) AS id) requested
    WHERE NOT (requested.id = ANY(order_ids))
  UNION ALL
  SELECT 'selected courses with linked batches', count(*) FROM public."Batch" b WHERE b."courseId" IN (SELECT id FROM test_courses)
  UNION ALL
  SELECT 'selected courses with retained enrollments or last-lesson references', count(*) FROM public."DirectEnrollment" e
  WHERE (e."courseId" IN (SELECT id FROM test_courses) OR e."lastLessonId" IN (SELECT id FROM test_lessons))
    AND e.id NOT IN (SELECT id FROM test_enrollments)
  UNION ALL
  SELECT 'selected lessons with retained progress', count(*) FROM public."LessonProgress" p
  WHERE p."lessonId" IN (SELECT id FROM test_lessons) AND p."enrollmentId" NOT IN (SELECT id FROM test_enrollments)
  UNION ALL
  SELECT 'selected courses with certificates outside the plan', count(*) FROM public."Certificate" c
  WHERE c."courseId" IN (SELECT id FROM test_courses) AND c.id NOT IN (SELECT id FROM test_certificates)
  UNION ALL
  SELECT 'selected courses with orders belonging to retained users', count(*) FROM public."CourseOrder" o
  WHERE o."courseId" IN (SELECT id FROM test_courses) AND o."userId" NOT IN (SELECT id FROM test_users)
  UNION ALL
  SELECT 'selected quizzes with activity by retained users',
    (SELECT count(*) FROM public."QuizAssignment" WHERE "quizId" IN (SELECT id FROM test_quizzes) AND "userId" NOT IN (SELECT id FROM test_users))
    + (SELECT count(*) FROM public."QuizAttempt" WHERE "quizId" IN (SELECT id FROM test_quizzes) AND "userId" NOT IN (SELECT id FROM test_users))
  UNION ALL
  SELECT 'selected assignments with submissions by retained users', count(*) FROM public."AssignmentSubmission" s
  WHERE s."assignmentId" IN (SELECT id FROM test_assignments) AND s.id NOT IN (SELECT id FROM test_submissions)
  UNION ALL
  SELECT 'unexpected cascade or write-on-delete foreign key', count(*)
  FROM pg_constraint fk JOIN pg_class parent ON parent.oid = fk.confrelid
  JOIN pg_namespace pns ON pns.oid = parent.relnamespace
  JOIN pg_class child ON child.oid = fk.conrelid JOIN pg_namespace cns ON cns.oid = child.relnamespace
  LEFT JOIN pg_attribute child_column ON child_column.attrelid = child.oid AND child_column.attnum = fk.conkey[1] AND cardinality(fk.conkey) = 1
  LEFT JOIN pg_attribute parent_column ON parent_column.attrelid = parent.oid AND parent_column.attnum = fk.confkey[1] AND cardinality(fk.confkey) = 1
  WHERE fk.contype = 'f' AND fk.confdeltype IN ('c', 'n', 'd') AND pns.nspname = 'public'
    AND parent.relname IN ('EmailJob', 'AssignmentReview', 'AssignmentSubmission', 'QuizAssignment', 'QuizAttempt', 'CertificateRequest', 'LessonProgress', 'CourseOrder', 'Certificate', 'DirectEnrollment', 'LessonResource', 'Lesson', 'CourseModule', 'Quiz', 'Assignment', 'Course', 'QuestionBankItem', 'Invitation', 'AuditLog', 'StudentAccount', 'Student', 'Trainer', 'TenantMembership', 'Session', 'AccountToken', 'User')
    AND NOT coalesce((cns.nspname = 'public' AND (parent.relname, child.relname, fk.confdeltype::text, child_column.attname, parent_column.attname) IN (
      SELECT parent_name, child_name, action, child_key, 'id' FROM (VALUES
        ('User', 'Session', 'c', 'userId'),
        ('User', 'AccountToken', 'c', 'userId'),
        ('User', 'QuizAssignment', 'c', 'userId'),
        ('Certificate', 'EmailJob', 'c', 'certificateId'),
        ('Lesson', 'LessonResource', 'c', 'lessonId'),
        ('Quiz', 'QuizAssignment', 'c', 'quizId'),
        ('Course', 'Batch', 'n', 'courseId')
      ) AS known(parent_name, child_name, action, child_key)
    )), false)
  UNION ALL
  SELECT 'enabled custom delete trigger on a cleanup table', count(*)
  FROM pg_trigger t JOIN pg_class r ON r.oid = t.tgrelid JOIN pg_namespace n ON n.oid = r.relnamespace
  WHERE n.nspname = 'public' AND r.relname IN ('EmailJob', 'AssignmentReview', 'AssignmentSubmission', 'QuizAssignment', 'QuizAttempt', 'CertificateRequest', 'LessonProgress', 'CourseOrder', 'Certificate', 'DirectEnrollment', 'LessonResource', 'Lesson', 'CourseModule', 'Quiz', 'Assignment', 'Course', 'QuestionBankItem', 'Invitation', 'AuditLog', 'StudentAccount', 'Student', 'Trainer', 'TenantMembership', 'Session', 'AccountToken', 'User')
    AND NOT t.tgisinternal AND t.tgenabled <> 'D' AND (t.tgtype & 8) <> 0
),
model_names (table_name) AS (SELECT unnest(ARRAY['EmailJob', 'AssignmentReview', 'AssignmentSubmission', 'QuizAssignment', 'QuizAttempt', 'CertificateRequest', 'LessonProgress', 'CourseOrder', 'Certificate', 'DirectEnrollment', 'LessonResource', 'Lesson', 'CourseModule', 'Quiz', 'Assignment', 'Course', 'QuestionBankItem', 'Invitation', 'AuditLog', 'StudentAccount', 'Student', 'Trainer', 'TenantMembership', 'Session', 'AccountToken', 'User']::text[])),
planned_counts AS (
  SELECT jsonb_object_agg(n.table_name, (SELECT count(*) FROM plan p WHERE p.table_name = n.table_name)) AS counts
  FROM model_names n
)
SELECT counts AS expected_counts,
       (SELECT jsonb_object_agg(check_name, blockers ORDER BY check_name) FROM checks) AS blockers
FROM planned_counts;

-- Baseline totals, including protected legacy models.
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

-- Order evidence for the private review, with provider identifiers and payment references omitted.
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
)
SELECT o.id, o."userId" AS user_id, o."courseId" AS course_id, o.status, o."paymentMethod" AS method,
       o."amountPaise" AS amount_paise, o."createdAt", o."verifiedAt",
       o."razorpayOrderId" IS NOT NULL AS provider_order_link,
       o."razorpayPaymentId" IS NOT NULL AS provider_payment_link,
       nullif(btrim(o."paymentReference"), '') IS NOT NULL AS has_payment_reference
FROM public."CourseOrder" o CROSS JOIN cfg
WHERE o.id = ANY(cfg.order_ids) OR o."userId" IN (SELECT id FROM test_users) OR o."courseId" IN (SELECT id FROM test_courses)
ORDER BY o.id;

-- Export this inventory before deletion. Only LMS-owned UUID URL patterns are reported.
-- Anything shared with a retained course is excluded from storage cleanup.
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
course_links AS (
  SELECT id AS course_id, "thumbnailUrl" AS url FROM public."Course"
  UNION ALL SELECT "courseId", "contentUrl" FROM public."Lesson"
  UNION ALL SELECT l."courseId", r.url FROM public."LessonResource" r JOIN public."Lesson" l ON l.id = r."lessonId"
),
asset_paths AS (
  SELECT course_id, substring(url FROM '/api/v1/media/(b2/[a-fA-F0-9-]{36}/[a-fA-F0-9-]{36}/[a-f0-9]{32}|[a-fA-F0-9-]{36})$') AS path
  FROM course_links
)
SELECT DISTINCT p.course_id,
       CASE WHEN p.path LIKE 'b2/%' THEN 'course-media/' || substr(p.path, 4) END AS b2_key,
       CASE WHEN p.path NOT LIKE 'b2/%' THEN p.path END AS legacy_local_asset_id,
       EXISTS (SELECT 1 FROM asset_paths other WHERE other.path = p.path AND NOT (other.course_id = ANY(cfg.course_ids))) AS shared_with_retained_course
FROM asset_paths p CROSS JOIN cfg
WHERE p.course_id = ANY(cfg.course_ids) AND p.path IS NOT NULL
ORDER BY p.course_id, b2_key, legacy_local_asset_id;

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
SELECT DISTINCT s."fileId" AS legacy_submission_file_id,
       EXISTS (
         SELECT 1 FROM public."AssignmentSubmission" retained
         WHERE retained."fileId" = s."fileId" AND NOT (retained."userId" = ANY(cfg.student_user_ids || cfg.test_admin_user_ids))
       ) AS shared_with_retained_submission
FROM public."AssignmentSubmission" s CROSS JOIN cfg
WHERE s."fileId" ~ '^[a-fA-F0-9-]{36}$' AND s."userId" = ANY(cfg.student_user_ids || cfg.test_admin_user_ids)
ORDER BY 1;
COMMIT;
