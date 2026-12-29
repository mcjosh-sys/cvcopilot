-- Cover letters move from resumes to jobs: one letter per job application.
--
-- One transaction. Prisma's schema engine sends a migration one statement at
-- a time, so without it a failure partway would leave letters deleted and the
-- table half changed.
BEGIN;

-- AlterTable
ALTER TABLE "cover_letters" ADD COLUMN "jobApplicationId" TEXT;

-- Letters on deleted resumes: deleted resumes can't be restored, so nobody
-- can reach these.
DELETE FROM "cover_letters" AS cl
USING "resumes" AS r
WHERE r."id" = cl."resumeId" AND r."isDeleted" = true;

-- Each letter goes to the job it was written for: among the jobs using its
-- resume, the one at the letter's company (then the same role, the newest,
-- the lowest id). Each resume has one letter and each job one resume, so no
-- job gets two letters.
UPDATE "cover_letters" AS cl
SET "jobApplicationId" = (
    SELECT j."id" FROM "job_applications" AS j
    WHERE j."resumeId" = cl."resumeId"
      AND j."userId" = cl."userId"
      AND lower(btrim(j."company")) = lower(btrim(cl."company"))
    ORDER BY (lower(btrim(j."role")) = lower(btrim(cl."role"))) DESC, j."updatedAt" DESC, j."id"
    LIMIT 1
)
WHERE btrim(cl."company") <> '';

-- A letter without a company goes to its resume's newest job, the one the
-- editor filled it in from.
UPDATE "cover_letters" AS cl
SET "jobApplicationId" = (
    SELECT j."id" FROM "job_applications" AS j
    WHERE j."resumeId" = cl."resumeId" AND j."userId" = cl."userId"
    ORDER BY j."updatedAt" DESC, j."id"
    LIMIT 1
)
WHERE btrim(cl."company") = '';

-- Never written and on no job: nothing worth a place on the board.
DELETE FROM "cover_letters"
WHERE "jobApplicationId" IS NULL AND btrim("body") = '';

-- A written letter with no job at its company gets a Saved job of its own,
-- for the company and role it was written for. The id comes from the
-- letter's, so the next statement can find it.
INSERT INTO "job_applications" ("id", "userId", "company", "role", "jobDescription", "resumeId", "createdAt", "updatedAt")
SELECT
    'c' || left(md5('cover-letter-job:' || cl."id"), 24),
    cl."userId",
    COALESCE(NULLIF(btrim(cl."company"), ''), 'Company not set'),
    COALESCE(NULLIF(btrim(cl."role"), ''), 'Role not set'),
    COALESCE(r."jobDescription", ''),
    cl."resumeId",
    cl."createdAt",
    CURRENT_TIMESTAMP
FROM "cover_letters" AS cl
JOIN "resumes" AS r ON r."id" = cl."resumeId"
WHERE cl."jobApplicationId" IS NULL;

UPDATE "cover_letters"
SET "jobApplicationId" = 'c' || left(md5('cover-letter-job:' || "id"), 24)
WHERE "jobApplicationId" IS NULL;

-- AlterTable
ALTER TABLE "cover_letters" ALTER COLUMN "jobApplicationId" SET NOT NULL;

-- DropForeignKey
ALTER TABLE "cover_letters" DROP CONSTRAINT "cover_letters_resumeId_fkey";

-- DropIndex
DROP INDEX "cover_letters_resumeId_key";

-- AlterTable
ALTER TABLE "cover_letters" DROP COLUMN "company",
DROP COLUMN "resumeId",
DROP COLUMN "role";

-- CreateIndex
CREATE UNIQUE INDEX "cover_letters_jobApplicationId_key" ON "cover_letters"("jobApplicationId");

-- AddForeignKey
ALTER TABLE "cover_letters" ADD CONSTRAINT "cover_letters_jobApplicationId_fkey" FOREIGN KEY ("jobApplicationId") REFERENCES "job_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
