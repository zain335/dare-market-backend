-- AlterTable
ALTER TABLE "DareSubmission" ADD COLUMN     "nextLevelConsent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LiveStream" ADD COLUMN     "status" VARCHAR(20) NOT NULL DEFAULT 'idle';
