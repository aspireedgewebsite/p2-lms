UPDATE "Course"
SET "category" = 'Data Science', "updatedAt" = CURRENT_TIMESTAMP
WHERE "tenantId" IS NULL
  AND "title" ILIKE 'Data Science'
  AND "category" ILIKE 'Data Analytics'
RETURNING "id", "title", "category";
