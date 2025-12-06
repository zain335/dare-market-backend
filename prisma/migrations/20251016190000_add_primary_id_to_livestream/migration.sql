-- AlterTable: Add primary id to LiveStream table
-- 1. Add new id column as BIGSERIAL
-- 2. Drop primary key constraint from muxId
-- 3. Add primary key constraint to id
-- 4. Add unique constraint to muxId
-- 5. Add index on muxId

-- Step 1: Add new id column with auto-increment
ALTER TABLE "LiveStream" ADD COLUMN "id" BIGSERIAL NOT NULL;

-- Step 2: Drop the existing primary key on muxId
ALTER TABLE "LiveStream" DROP CONSTRAINT "LiveStream_pkey";

-- Step 3: Add primary key constraint on id
ALTER TABLE "LiveStream" ADD CONSTRAINT "LiveStream_pkey" PRIMARY KEY ("id");

-- Step 4: Add unique constraint on muxId
ALTER TABLE "LiveStream" ADD CONSTRAINT "LiveStream_muxId_key" UNIQUE ("muxId");

-- Step 5: Create index on muxId (for performance)
CREATE INDEX "LiveStream_muxId_idx" ON "LiveStream"("muxId");

