-- MANUAL REVIEW REQUIRED. Run this entire file in one SQL Editor execution.
-- For a rehearsal replace the final COMMIT with ROLLBACK and use a disposable Neon branch.
BEGIN;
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

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';
SELECT pg_advisory_xact_lock(hashtext('aspireedge-one-time-production-cleanup'));

CREATE TEMP TABLE reset_config ON COMMIT DROP AS
SELECT manifest.*,
  'aspireedge_lms'::text AS expected_database,
  NULL::jsonb AS expected_counts,
  false AS execute_confirmed
FROM (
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
) manifest;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_temp.reset_config
    WHERE execute_confirmed AND expected_counts IS NOT NULL
      AND jsonb_typeof(expected_counts) = 'object'
      AND current_database() = expected_database
  ) THEN
    RAISE EXCEPTION 'Cleanup not enabled, expected counts missing, or wrong database.';
  END IF;
END;
$$;

-- Freeze changes to the selected data while rebuilding and executing the plan.
LOCK TABLE
  public."AccountToken",
  public."Assignment",
  public."AssignmentReview",
  public."AssignmentSubmission",
  public."AuditLog",
  public."Batch",
  public."Certificate",
  public."CertificateRequest",
  public."Course",
  public."CourseModule",
  public."CourseOrder",
  public."DirectEnrollment",
  public."EmailJob",
  public."Invitation",
  public."Lesson",
  public."LessonProgress",
  public."LessonResource",
  public."QuestionBankItem",
  public."Quiz",
  public."QuizAssignment",
  public."QuizAttempt",
  public."Session",
  public."Student",
  public."StudentAccount",
  public."TenantMembership",
  public."Trainer",
  public."User"
IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE reset_plan ON COMMIT DROP AS
WITH cfg AS (SELECT * FROM pg_temp.reset_config),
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
)
SELECT * FROM plan;

CREATE TEMP TABLE reset_blockers ON COMMIT DROP AS
WITH cfg AS (SELECT * FROM pg_temp.reset_config),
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
plan AS (SELECT * FROM pg_temp.reset_plan),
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
)
SELECT * FROM checks WHERE blockers > 0;

DO $$
DECLARE
  reasons text;
  actual jsonb;
BEGIN
  SELECT string_agg(check_name || ' (' || blockers::text || ')', '; ' ORDER BY check_name)
  INTO reasons FROM pg_temp.reset_blockers;
  IF reasons IS NOT NULL THEN
    RAISE EXCEPTION 'Cleanup blocked: %', reasons;
  END IF;
  SELECT counts INTO actual FROM (
    WITH plan AS (SELECT * FROM pg_temp.reset_plan), model_names (table_name) AS (SELECT unnest(ARRAY['EmailJob', 'AssignmentReview', 'AssignmentSubmission', 'QuizAssignment', 'QuizAttempt', 'CertificateRequest', 'LessonProgress', 'CourseOrder', 'Certificate', 'DirectEnrollment', 'LessonResource', 'Lesson', 'CourseModule', 'Quiz', 'Assignment', 'Course', 'QuestionBankItem', 'Invitation', 'AuditLog', 'StudentAccount', 'Student', 'Trainer', 'TenantMembership', 'Session', 'AccountToken', 'User']::text[])),
planned_counts AS (
  SELECT jsonb_object_agg(n.table_name, (SELECT count(*) FROM plan p WHERE p.table_name = n.table_name)) AS counts
  FROM model_names n
)
    SELECT counts FROM planned_counts
  ) planned;
  IF actual IS DISTINCT FROM (SELECT expected_counts FROM pg_temp.reset_config) THEN
    RAISE EXCEPTION 'Cleanup blocked: target counts changed. Re-run the read-only preview.';
  END IF;
END;
$$;

-- Deletion order is child first. The principal administrator is excluded upstream.
DELETE FROM public."EmailJob" target USING pg_temp.reset_plan p
WHERE p.table_name = 'EmailJob' AND target."id" = p.key1;

DELETE FROM public."AssignmentReview" target USING pg_temp.reset_plan p
WHERE p.table_name = 'AssignmentReview' AND target."id" = p.key1;

DELETE FROM public."AssignmentSubmission" target USING pg_temp.reset_plan p
WHERE p.table_name = 'AssignmentSubmission' AND target."id" = p.key1;

DELETE FROM public."QuizAssignment" target USING pg_temp.reset_plan p
WHERE p.table_name = 'QuizAssignment' AND target."quizId" = p.key1 AND target."userId" = p.key2;

DELETE FROM public."QuizAttempt" target USING pg_temp.reset_plan p
WHERE p.table_name = 'QuizAttempt' AND target."id" = p.key1;

DELETE FROM public."CertificateRequest" target USING pg_temp.reset_plan p
WHERE p.table_name = 'CertificateRequest' AND target."enrollmentId" = p.key1;

DELETE FROM public."LessonProgress" target USING pg_temp.reset_plan p
WHERE p.table_name = 'LessonProgress' AND target."id" = p.key1;

DELETE FROM public."CourseOrder" target USING pg_temp.reset_plan p
WHERE p.table_name = 'CourseOrder' AND target."id" = p.key1;

DELETE FROM public."Certificate" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Certificate' AND target."id" = p.key1;

DELETE FROM public."DirectEnrollment" target USING pg_temp.reset_plan p
WHERE p.table_name = 'DirectEnrollment' AND target."id" = p.key1;

DELETE FROM public."LessonResource" target USING pg_temp.reset_plan p
WHERE p.table_name = 'LessonResource' AND target."id" = p.key1;

DELETE FROM public."Lesson" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Lesson' AND target."id" = p.key1;

DELETE FROM public."CourseModule" target USING pg_temp.reset_plan p
WHERE p.table_name = 'CourseModule' AND target."id" = p.key1;

DELETE FROM public."Quiz" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Quiz' AND target."id" = p.key1;

DELETE FROM public."Assignment" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Assignment' AND target."id" = p.key1;

DELETE FROM public."Course" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Course' AND target."id" = p.key1;

DELETE FROM public."QuestionBankItem" target USING pg_temp.reset_plan p
WHERE p.table_name = 'QuestionBankItem' AND target."id" = p.key1;

DELETE FROM public."Invitation" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Invitation' AND target."id" = p.key1;

DELETE FROM public."AuditLog" target USING pg_temp.reset_plan p
WHERE p.table_name = 'AuditLog' AND target."id" = p.key1;

DELETE FROM public."StudentAccount" target USING pg_temp.reset_plan p
WHERE p.table_name = 'StudentAccount' AND target."id" = p.key1;

DELETE FROM public."Student" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Student' AND target."id" = p.key1;

DELETE FROM public."Trainer" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Trainer' AND target."id" = p.key1;

DELETE FROM public."TenantMembership" target USING pg_temp.reset_plan p
WHERE p.table_name = 'TenantMembership' AND target."id" = p.key1;

DELETE FROM public."Session" target USING pg_temp.reset_plan p
WHERE p.table_name = 'Session' AND target."id" = p.key1;

DELETE FROM public."AccountToken" target USING pg_temp.reset_plan p
WHERE p.table_name = 'AccountToken' AND target."id" = p.key1;

DELETE FROM public."User" target USING pg_temp.reset_plan p
WHERE p.table_name = 'User' AND target."id" = p.key1;

DO $$
BEGIN
  IF
  EXISTS (SELECT 1 FROM public."EmailJob" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'EmailJob' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."AssignmentReview" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'AssignmentReview' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."AssignmentSubmission" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'AssignmentSubmission' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."QuizAssignment" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'QuizAssignment' AND target."quizId" = p.key1 AND target."userId" = p.key2)
  OR
  EXISTS (SELECT 1 FROM public."QuizAttempt" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'QuizAttempt' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."CertificateRequest" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'CertificateRequest' AND target."enrollmentId" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."LessonProgress" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'LessonProgress' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."CourseOrder" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'CourseOrder' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Certificate" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Certificate' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."DirectEnrollment" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'DirectEnrollment' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."LessonResource" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'LessonResource' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Lesson" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Lesson' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."CourseModule" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'CourseModule' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Quiz" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Quiz' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Assignment" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Assignment' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Course" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Course' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."QuestionBankItem" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'QuestionBankItem' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Invitation" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Invitation' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."AuditLog" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'AuditLog' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."StudentAccount" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'StudentAccount' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Student" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Student' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Trainer" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Trainer' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."TenantMembership" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'TenantMembership' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."Session" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'Session' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."AccountToken" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'AccountToken' AND target."id" = p.key1)
  OR
  EXISTS (SELECT 1 FROM public."User" target JOIN pg_temp.reset_plan p
          ON p.table_name = 'User' AND target."id" = p.key1)
  THEN RAISE EXCEPTION 'Verification failed: a planned row survived.'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."User" u JOIN pg_temp.reset_config cfg ON u.id = cfg.main_admin_id
    WHERE u."platformRole" = 'SUPER_ADMIN' AND nullif(u."passwordHash", '') IS NOT NULL
  ) THEN RAISE EXCEPTION 'Verification failed: the main administrator is unavailable.'; END IF;
END;
$$;

-- Record attempted totals privately. They are committed only if the final statement succeeds.
SELECT table_name, count(*) AS deleted_rows FROM pg_temp.reset_plan GROUP BY table_name ORDER BY table_name;
COMMIT;
