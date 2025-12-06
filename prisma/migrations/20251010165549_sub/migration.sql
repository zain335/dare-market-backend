-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WINNER');

-- CreateTable
CREATE TABLE "DareSubmission" (
    "id" TEXT NOT NULL,
    "dareMint" VARCHAR(44) NOT NULL,
    "submitterWallet" VARCHAR(44) NOT NULL,
    "submitterSlot" INTEGER NOT NULL,
    "proofUrl" TEXT,
    "proofIpfsCid" VARCHAR(65),
    "description" TEXT,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "moderatorNotes" TEXT,
    "reviewedBy" VARCHAR(44),
    "reviewedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DareSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DareSubmission_dareMint_idx" ON "DareSubmission"("dareMint");

-- CreateIndex
CREATE INDEX "DareSubmission_status_idx" ON "DareSubmission"("status");

-- CreateIndex
CREATE INDEX "DareSubmission_submitterWallet_idx" ON "DareSubmission"("submitterWallet");

-- CreateIndex
CREATE UNIQUE INDEX "DareSubmission_dareMint_submitterWallet_key" ON "DareSubmission"("dareMint", "submitterWallet");

-- AddForeignKey
ALTER TABLE "DareSubmission" ADD CONSTRAINT "DareSubmission_dareMint_fkey" FOREIGN KEY ("dareMint") REFERENCES "Dare"("mint") ON DELETE CASCADE ON UPDATE CASCADE;
