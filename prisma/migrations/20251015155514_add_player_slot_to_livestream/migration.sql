-- Add playerWallet and playerSlot columns to LiveStream table
ALTER TABLE "LiveStream" ADD COLUMN "playerWallet" VARCHAR(44);
ALTER TABLE "LiveStream" ADD COLUMN "playerSlot" INTEGER;

-- Create indexes for new columns
CREATE INDEX "LiveStream_dareMint_idx" ON "LiveStream"("dareMint");
CREATE INDEX "LiveStream_playerWallet_idx" ON "LiveStream"("playerWallet");

-- Create unique constraint for dareMint + playerSlot combination
-- This ensures only one stream per player slot per dare
CREATE UNIQUE INDEX "LiveStream_dareMint_playerSlot_key" ON "LiveStream"("dareMint", "playerSlot");
