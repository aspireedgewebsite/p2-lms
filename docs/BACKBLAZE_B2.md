# Backblaze B2 course storage

Use the existing private bucket `aspireedge-lms-storage`. The application signs S3-compatible requests only for this bucket. The LMS stores stable API links in the existing lesson, resource, and course fields. The browser uploads file bytes directly to B2. The API checks the expected size and format using object metadata and bounded ranges, then copies the verified version to a separate private key. Multipart upload is used for videos over 16 MiB, with 16 MiB parts. Videos support up to 500 MiB and PDFs, PPT, PPTX, PNG, and JPEG support up to 50 MiB.

## Render

Set these variables on the LMS web service. Enter the two key values directly in Render.

| Name | Value |
| --- | --- |
| `B2_S3_ENDPOINT` | `https://s3.us-east-005.backblazeb2.com` |
| `B2_REGION` | `us-east-005` |
| `B2_BUCKET` | `aspireedge-lms-storage` |
| `B2_KEY_ID` | Your bucket-specific keyID |
| `B2_APPLICATION_KEY` | Your bucket-specific applicationKey |
| `API_ORIGIN` | `https://lms.aspireedgegroup.com` |
| `WEB_ORIGIN` | `https://lms.aspireedgegroup.com` |
| `VITE_API_URL` | `https://lms.aspireedgegroup.com/api/v1` at build time |

Keep production secrets in Render and use the same public origin when saving new media links. A rebuild is needed if `VITE_API_URL` changes. Keep the current database, payment, mail and certificate variables in place. This update requires no database migration.

## Bucket CORS

Apply the exact S3 CORS rules in [backblaze-cors.json](backblaze-cors.json). If the console exposes individual fields, use the **S3-compatible API** and the matching origin, methods, headers, and cache age in that file. With an already authenticated AWS CLI profile authorized to edit bucket CORS, you can apply the same rule from the repo root:

```bash
aws s3api put-bucket-cors --bucket aspireedge-lms-storage --region us-east-005 --endpoint-url https://s3.us-east-005.backblazeb2.com --cors-configuration file://docs/backblaze-cors.json
```

This replaces the S3 CORS configuration. Preserve any existing independent rules the bucket still needs. Configure CORS as a bucket administrator if the runtime application key cannot edit bucket settings. Keep the bucket private. The rule allows direct browser PUTs, playback GETs, and HEAD with the listed headers from the production site only.

Use a lifecycle rule on the **`course-media-staging/`** prefix to expire staged objects and cancel unfinished multipart uploads after a short retention period, such as two days. Leave **`course-media/`** outside that rule. The browser attempts to abort failed uploads, and the lifecycle rule handles closed tabs and abandoned transfers.

## Access and verification

The API requires active enrollment and a visible lesson before signing B2 downloads or playback for students. Published course thumbnails remain available to visitors. A B2 lesson file still requires enrollment when the lesson is marked as a public preview. Signed reads expire after five minutes. Videos use B2 byte ranges, and Reload requests fresh authorization and resumes at the previous position. Any legacy direct B2 lesson URLs must be replaced through the course media uploader. Existing local course media links and local previews still use local storage. Leave all five B2 variables blank to use local course uploads in development. Existing assignment-submission storage is separate from this course-media flow.

After deployment, verify an admin can upload a PDF and a video larger than 16 MiB, confirm seeking sends range requests, and confirm an unenrolled student cannot fetch a signed URL for a premium lesson. Uploads and downloads travel between the browser and B2. The server only signs, validates small ranges, and finalizes the upload.
