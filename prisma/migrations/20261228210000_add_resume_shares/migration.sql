-- CreateTable
CREATE TABLE "resume_shares" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resumeId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "hideContact" BOOLEAN NOT NULL DEFAULT false,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resume_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "resume_shares_resumeId_key" ON "resume_shares"("resumeId");

-- CreateIndex
CREATE UNIQUE INDEX "resume_shares_slug_key" ON "resume_shares"("slug");

-- CreateIndex
CREATE INDEX "resume_shares_userId_idx" ON "resume_shares"("userId");

-- AddForeignKey
ALTER TABLE "resume_shares" ADD CONSTRAINT "resume_shares_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
