-- AlterTable
ALTER TABLE "LiveStream" ADD COLUMN "uploadId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "LiveStream_uploadId_key" ON "LiveStream"("uploadId");

