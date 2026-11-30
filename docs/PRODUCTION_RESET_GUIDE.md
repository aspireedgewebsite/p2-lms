# One-time production test-data cleanup

These scripts target records by IDs you review and enter. They cannot determine whether a customer or payment is genuine. Leave any uncertain or retention-required record out of the manifest. The default cleanup config raises an error before any deletion.

## 1. Confirm the production target and recovery plan

1. In Render, identify the Neon endpoint hostname in the running service's `DATABASE_URL`. In Neon, match it against **Connect** and select the same branch and database in SQL Editor. The script defaults to `aspireedge_lms`. The SQL database name does not distinguish branches, so confirm the branch separately. Keep connection strings and passwords private.
2. Record the exact pre-cleanup UTC time and create a backup branch or a protected dump. Check that the backup contains the main administrator and the records you intend to remove. Confirm how far your Neon restore window extends and rehearse against a disposable branch.
3. Pause writes for the reviewed cleanup window, including test checkouts, admin activity, and the certificate mail worker. Check for active payment activity before starting. An external payment confirmation can arrive after cleanup. Resolve pending or in-flight payments with the provider first.
4. Identify the main administrator's **User.id** privately and confirm that it is the login you intend to keep. You can list administrator IDs without printing email addresses or password hashes:

   ```sql
   SELECT id, "createdAt", nullif("passwordHash", '') IS NOT NULL AS has_password
   FROM public."User" WHERE "platformRole" = 'SUPER_ADMIN'
   ORDER BY "createdAt";
   ```

   If IDs alone are ambiguous, compare the known login privately in Neon. Retain every administrator you cannot positively identify as a test account.

## 2. Preview the deletion plan

1. Open [production-reset-preview.sql](production-reset-preview.sql). Fill the JSON manifest at the top of the preview file, then copy it into the verification file. Use JSON arrays such as `["reviewed-id-1", "reviewed-id-2"]` and retain all manifest fields. Use **User IDs** for student and admin arrays. Enter the ID of each confirmed test course, order, or independently selected record. Question bank items, invitations, orphan email jobs and audit rows require explicit IDs. Test certificates linked to selected users are included automatically. Standalone test certificates for retained users must be listed explicitly. Leave arrays empty for any category you are keeping.
2. Run the entire preview file in the SQL Editor as a single execution. It uses a read-only transaction and returns the planned counts, blockers, baseline totals, relevant order IDs, and a storage inventory. Every blocker must be zero. Save the baseline and inventory privately before deletion. The output does not include password hashes, tokens, provider payment IDs, email contents, or signed asset URLs.
3. Review **every** matching order with your payment records. Only enter its ID in `order_ids` after verifying it is a disposable test record. A paid order, Razorpay-linked order, or order with a recorded payment reference also needs its ID in `independently_confirmed_test_financial_order_ids`. Confirm Razorpay records in **Test Mode**. For offline payments, confirm that no real money was received and no retention obligation applies. Real, live-mode, unknown, or retained orders must stay. Remove their linked users and courses from the deletion manifest where needed. The script cannot establish payment mode or legal retention from the LMS database. It does not contact Razorpay or issue refunds.
4. If any selected course has retained student activity, a retained certificate, retained progress, or a linked batch, remove it from the plan. If any database table is missing or an unexpected foreign key or delete trigger is reported, review the actual production schema before proceeding. Keep unknown tables and relationships intact. Optional plain-text attribution fields may retain a deleted test admin's ID on retained records. The script does not rewrite historical issuer, reviewer, verifier, grant, or audit attribution.
5. Copy the complete `expected_counts` JSON from the first preview result. Keep the reviewed IDs and counts together.

### Scope and deletion order

| Order | Tables |
| --- | --- |
| 1 | `EmailJob`, `AssignmentReview`, `AssignmentSubmission`, `QuizAssignment`, `QuizAttempt` |
| 2 | `CertificateRequest`, `LessonProgress`, explicitly approved `CourseOrder`, `Certificate`, `DirectEnrollment` |
| 3 | `LessonResource`, `Lesson`, `CourseModule`, `Quiz`, `Assignment`, `Course` |
| 4 | Explicit `QuestionBankItem`, `Invitation`, `AuditLog`; selected users' `StudentAccount`, legacy `Student`, `Trainer`, and `TenantMembership` |
| 5 | `Session`, `AccountToken`, then `User` |

Video and lesson PDF files are represented by `Lesson.contentUrl`. PDF and PPT links can also live in `LessonResource.url`. Course images use `Course.thumbnailUrl`. Prisma stores OTP state in `User` and uses `Session` for sign-in and `AccountToken` for recovery. There is no separate refresh-token table in this repository. Removing a test user removes only that user's auth state. Certificate jobs are linked by `EmailJob.certificateId`; legacy standalone queue rows are selected by explicit ID or a test user's recipient address that matches no retained account.

`Tenant`, `Internship`, `Batch`, `SubscriptionPlan`, and `Subscription` stay intact. The principal administrator, credentials, sessions, and recovery records are protected. All tables and schema definitions, `_prisma_migrations` when present, and the three `CourseTrack` enum values are preserved. The cleanup does not touch configuration, source, branding, provider accounts, or certificate rendering assets.

## 3. Rehearse and execute the database cleanup manually

1. In [production-reset.sql](production-reset.sql), fill the same manifest, verify `expected_database`, and replace `NULL::jsonb AS expected_counts` with `'<paste the complete preview JSON>'::jsonb AS expected_counts`. Set `execute_confirmed` to `true` only for the reviewed run. Keep the database name and SQL quoted values intact.
2. On the disposable branch, replace the **final** `COMMIT;` with `ROLLBACK;`. Run the **entire** file in one SQL Editor execution. The script holds locks, rebuilds the plan, checks blockers and counts, deletes child rows first, and checks that the main administrator and planned deletions are consistent. Inspect the attempted counts, then verify the rollback by rerunning the preview. Keep this rehearsal separate from the live branch.
3. On the confirmed live branch, rerun the read-only preview while writes are paused. If counts differ or blockers appear, review the updated plan. Run the entire reviewed cleanup file once with its final `COMMIT;` present. An error before commit aborts the transaction. Do not run individual deletions or manually edit the delete order to bypass a blocker.
4. Run [production-reset-verification.sql](production-reset-verification.sql) with the same IDs. Confirm **admin_login_record_present** is true, all target counts are zero, and protected tables and migration history match the baseline. Sign in as the main admin and check the catalog, enrollment views, and any retained certificate verification links. Confirm the Render and provider configurations are still present before resuming writes.

## 4. Review Backblaze storage before deleting anything

The application owns two B2 prefixes:

- `course-media/<courseId>/<assetId>/<revision>` for finalized course media.
- `course-media-staging/<courseId>/<assetId>` for staging and multipart transfers.

The certificate stamp is a private server file configured by `CERTIFICATE_SIGNATURE_STAMP_PATH`. Company logos are application assets. Neither belongs to these B2 course prefixes. Assignment submission files, when present on local disk, are in `LOCAL_STORAGE_PATH/submissions` as a PDF and a JSON metadata pair. Legacy course files on local disk use an asset UUID with `.bin` and `.json` files at the local storage root. Review those exact pairs separately using the preview inventory. Keep shared assets, external links, branding, private stamp files, and every unknown prefix.

Use an existing privately configured AWS CLI profile for this bucket. Use a read-only profile for inventory and an authorized operator profile with version-deletion permissions only when you are ready. These PowerShell commands list keys, versions and incomplete multipart uploads without deleting anything:

```powershell
$B2Profile = 'aspireedge-b2-review'
$Bucket = 'aspireedge-lms-storage'
$Endpoint = 'https://s3.us-east-005.backblazeb2.com'
$Region = 'us-east-005'
$CourseId = '<confirmed test course UUID>'
if ($CourseId -notmatch '^[0-9a-fA-F-]{36}$') { throw 'Set the reviewed course UUID first.' }

aws s3api list-objects-v2 --bucket $Bucket --delimiter '/' --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
aws s3api list-object-versions --bucket $Bucket --prefix "course-media/${CourseId}/" --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
aws s3api list-object-versions --bucket $Bucket --prefix "course-media-staging/${CourseId}/" --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
aws s3api list-multipart-uploads --bucket $Bucket --prefix "course-media-staging/${CourseId}/" --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
```

For each candidate, match the exact key against the saved preview. Skip anything shared with a retained course. If a key is absent from the preview, verify ownership from upload history and check retained course pages, links and stored references before approving it. Prefix listing is discovery only. Some older versions and delete markers may affect which content is visible, so review their sequence. Preserve any version you may need for recovery by downloading it to a private backup and recording the version ID and original key.

After SQL verification, remove only one reviewed, exact key/version pair at a time. Permanent version deletion cannot be undone. Use the provider's returned version ID rather than guessing it, and avoid a blind delete without a version ID:

```powershell
$B2Profile = 'aspireedge-b2-cleanup'
$Key = '<exact reviewed test media key>'
$VersionId = '<exact version ID from the listing>'
$uuid = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
$escapedCourse = [regex]::Escape($CourseId)
$approvedPath = "^(?:course-media/$escapedCourse/$uuid/[a-f0-9]{32}|course-media-staging/$escapedCourse/$uuid)$"
if ($Key -notmatch $approvedPath -or $VersionId -notmatch '^[A-Za-z0-9_-]+$') { throw 'Enter an exact reviewed key and version ID.' }

aws s3api list-object-versions --bucket $Bucket --prefix $Key --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
# Optional backup before permanent deletion. Use a private destination outside source control.
aws s3api get-object --bucket $Bucket --key $Key --version-id $VersionId --endpoint-url $Endpoint --region $Region --profile $B2Profile 'C:/private-backup/reviewed-test-media.bin'

# Run only after confirming the exact pair, backups, and database verification.
aws s3api delete-object --bucket $Bucket --key $Key --version-id $VersionId --endpoint-url $Endpoint --region $Region --profile $B2Profile
aws s3api list-object-versions --bucket $Bucket --prefix $Key --endpoint-url $Endpoint --region $Region --profile $B2Profile --no-cli-pager
```

Review delete markers separately. Deleting a marker may expose an older version of the same object. If removing every version of a confirmed test-only key, remove the confirmed data versions first and review remaining markers last. The optional backup command applies to data versions. Delete markers have no file contents.

For a confirmed abandoned test upload, abort only the exact staging key and Upload ID shown by the multipart listing:

```powershell
$UploadId = '<exact reviewed UploadId>'
if ($Key -notmatch "^course-media-staging/$escapedCourse/$uuid$" -or $UploadId -eq '<exact reviewed UploadId>' -or -not $UploadId) { throw 'Enter the reviewed staging key and upload ID.' }
aws s3api abort-multipart-upload --bucket $Bucket --key $Key --upload-id $UploadId --endpoint-url $Endpoint --region $Region --profile $B2Profile
```

B2 inventory and version operations are documented in [B2 List Object Versions](https://www.backblaze.com/apidocs/s3-list-object-versions) and [AWS CLI Delete Object](https://docs.aws.amazon.com/cli/latest/reference/s3api/delete-object.html). These commands leave the bucket and CORS rules intact.

## 5. Rollback and recovery

- **Before commit:** Use `ROLLBACK` as the final statement in the same execution for a rehearsal. A failed transaction before commit cannot make partial changes. If the editor disconnects or the result is ambiguous, run the verification file before reacting.
- **After commit:** A SQL rollback no longer applies. Restore to an isolated Neon branch from the recorded pre-cleanup point or use the protected backup. Compare the recovered data with production. Restore specific rows in dependency order or prepare a reviewed branch cutover. A full rewind can discard legitimate writes made since the cleanup, so reconcile those writes first. [Neon restore guide](https://neon.com/docs/postgres/backup-restore/branch-restore)
- **After B2 version deletion:** Restore from the independent media backup if necessary. Upload the recovered bytes under the original key with the original content type and disposition. The restored object receives a new version ID. This is why B2 deletion is deferred until after database verification and backup review.
