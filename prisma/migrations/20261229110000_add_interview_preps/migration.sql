-- AlterEnum
ALTER TYPE "AIFeature" ADD VALUE 'INTERVIEW_PREP';

-- CreateTable
CREATE TABLE "interview_preps" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobApplicationId" TEXT NOT NULL,
    "resumeId" TEXT,
    "questions" JSONB NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "writtenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interview_preps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "interview_preps_jobApplicationId_key" ON "interview_preps"("jobApplicationId");

-- CreateIndex
CREATE INDEX "interview_preps_userId_idx" ON "interview_preps"("userId");

-- CreateIndex
CREATE INDEX "interview_preps_resumeId_idx" ON "interview_preps"("resumeId");

-- AddForeignKey
ALTER TABLE "interview_preps" ADD CONSTRAINT "interview_preps_jobApplicationId_fkey" FOREIGN KEY ("jobApplicationId") REFERENCES "job_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_preps" ADD CONSTRAINT "interview_preps_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "resumes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
