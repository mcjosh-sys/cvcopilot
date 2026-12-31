-- CreateEnum
CREATE TYPE "TimedAccess" AS ENUM ('TRIAL', 'PASS');

-- AlterTable
ALTER TABLE "user_subscriptions" ADD COLUMN     "accessEndsAt" TIMESTAMP(3),
ADD COLUMN     "accessKind" "TimedAccess",
ADD COLUMN     "trialUsedAt" TIMESTAMP(3);
