-- CreateTable
CREATE TABLE "Candle" (
    "mint" VARCHAR(44) NOT NULL,
    "bucketTs" BIGINT NOT NULL,
    "o" BIGINT NOT NULL,
    "h" BIGINT NOT NULL,
    "l" BIGINT NOT NULL,
    "c" BIGINT NOT NULL,
    "v" BIGINT NOT NULL,

    CONSTRAINT "Candle_pkey" PRIMARY KEY ("mint","bucketTs")
);

-- CreateIndex
CREATE INDEX "Candle_mint_idx" ON "Candle"("mint");
