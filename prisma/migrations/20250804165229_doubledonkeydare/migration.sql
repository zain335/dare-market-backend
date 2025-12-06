-- CreateTable
CREATE TABLE "DonkeySnapshot" (
    "mint" VARCHAR(44) NOT NULL,
    "pct" INTEGER NOT NULL,
    "firstSeen" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DonkeySnapshot_pkey" PRIMARY KEY ("mint")
);

-- CreateTable
CREATE TABLE "DonkeyEvent" (
    "id" BIGSERIAL NOT NULL,
    "mint" VARCHAR(44) NOT NULL,
    "pct" INTEGER NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,
    "txSig" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DonkeyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DonkeyEvent_mint_idx" ON "DonkeyEvent"("mint");

-- CreateIndex
CREATE INDEX "DonkeyEvent_pct_idx" ON "DonkeyEvent"("pct");

-- AddForeignKey
ALTER TABLE "DonkeySnapshot" ADD CONSTRAINT "DonkeySnapshot_mint_fkey" FOREIGN KEY ("mint") REFERENCES "Dare"("mint") ON DELETE CASCADE ON UPDATE CASCADE;
