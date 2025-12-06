-- CreateEnum
CREATE TYPE "DonationStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- CreateTable
CREATE TABLE "Donation" (
    "id" TEXT NOT NULL,
    "dareMint" VARCHAR(44),
    "donor" VARCHAR(44) NOT NULL,
    "recipient" VARCHAR(44) NOT NULL,
    "lamports" BIGINT NOT NULL,
    "txSignature" VARCHAR(88),
    "status" "DonationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "Donation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Donation_dareMint_idx" ON "Donation"("dareMint");
