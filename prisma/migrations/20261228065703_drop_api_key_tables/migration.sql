-- DropForeignKey
ALTER TABLE "api_access_logs" DROP CONSTRAINT "api_access_logs_apiKeyId_fkey";

-- DropTable
DROP TABLE "api_access_logs";

-- DropTable
DROP TABLE "api_keys";
