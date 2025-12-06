-- AlterTable
ALTER TABLE "LiveStream" ADD COLUMN     "assetCreatedAt" TIMESTAMP(3),
ADD COLUMN     "assetDuration" DOUBLE PRECISION,
ADD COLUMN     "assetId" TEXT,
ADD COLUMN     "assetPlaybackId" TEXT,
ADD COLUMN     "assetStatus" TEXT;
