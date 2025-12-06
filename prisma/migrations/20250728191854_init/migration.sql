-- CreateEnum
CREATE TYPE "DareStatus" AS ENUM ('unverified', 'censored', 'open', 'accepted', 'completed', 'failed', 'withdrawn');

-- CreateEnum
CREATE TYPE "DareTradeStatus" AS ENUM ('closed', 'open', 'migrationRequired', 'migrated', 'banned', 'withdrawn');

-- CreateEnum
CREATE TYPE "TradeSide" AS ENUM ('buy', 'sell');

-- CreateEnum
CREATE TYPE "EventType" AS ENUM ('created', 'accepted', 'trade', 'completed', 'failed', 'withdrawn', 'banned', 'unbanned', 'migrated');

-- CreateTable
CREATE TABLE "Dare" (
    "mint" VARCHAR(44) NOT NULL,
    "creator" VARCHAR(44) NOT NULL,
    "payoutLamports" BIGINT NOT NULL,
    "status" "DareStatus" NOT NULL,
    "tradeStatus" "DareTradeStatus" NOT NULL,
    "tokenProgram" VARCHAR(44) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isBlocked" BOOLEAN NOT NULL,
    "cid" VARCHAR(65) NOT NULL,
    "v0" BIGINT NOT NULL,
    "v1" BIGINT NOT NULL,
    "reserve0" BIGINT NOT NULL,
    "reserve1" BIGINT NOT NULL,
    "submitter0" VARCHAR(44),
    "submitter1" VARCHAR(44),
    "submitter2" VARCHAR(44),
    "playerPayout" BIGINT NOT NULL,
    "creatorPayout" BIGINT NOT NULL,
    "migrationThreshold" BIGINT NOT NULL,
    "migrationFee" BIGINT NOT NULL,
    "openTimestamp" TIMESTAMP(3) NOT NULL,
    "successTime" TIMESTAMP(3),
    "failTs" TIMESTAMP(3),
    "oldTradeStatus" "DareTradeStatus",
    "openDuration" BIGINT NOT NULL,

    CONSTRAINT "Dare_pkey" PRIMARY KEY ("mint")
);

-- CreateTable
CREATE TABLE "Trade" (
    "id" BIGSERIAL NOT NULL,
    "dareMint" VARCHAR(44) NOT NULL,
    "txSig" TEXT NOT NULL,
    "user" VARCHAR(44) NOT NULL,
    "solAmount" BIGINT NOT NULL,
    "tokenAmount" BIGINT NOT NULL,
    "feeLamports" BIGINT NOT NULL,
    "side" "TradeSide" NOT NULL,
    "slot" BIGINT NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DareEvent" (
    "id" BIGSERIAL NOT NULL,
    "dareMint" VARCHAR(44),
    "type" "EventType" NOT NULL,
    "payload" JSONB NOT NULL,
    "slot" BIGINT NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DareEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "isEnabled" BOOLEAN NOT NULL,
    "payoutMin" BIGINT NOT NULL,
    "payoutMax" BIGINT NOT NULL,
    "creationFee" BIGINT NOT NULL,
    "feeRecipient" VARCHAR(44) NOT NULL,
    "tokenProgram" VARCHAR(44) NOT NULL,
    "tradeFeeBps" INTEGER NOT NULL,
    "updatedSlot" BIGINT NOT NULL,

    CONSTRAINT "Config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Moderator" (
    "pubkey" VARCHAR(44) NOT NULL,
    "isEnabled" BOOLEAN NOT NULL,
    "updatedSlot" BIGINT NOT NULL,

    CONSTRAINT "Moderator_pkey" PRIMARY KEY ("pubkey")
);

-- CreateTable
CREATE TABLE "FireblocksVault" (
    "tokenMint" VARCHAR(44) NOT NULL,
    "vaultId" TEXT NOT NULL,
    "depositAddr" TEXT NOT NULL,
    "memo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FireblocksVault_pkey" PRIMARY KEY ("tokenMint")
);

-- CreateTable
CREATE TABLE "LiveStream" (
    "muxId" TEXT NOT NULL,
    "dareMint" VARCHAR(44),
    "playbackId" TEXT NOT NULL,
    "streamKey" TEXT NOT NULL,
    "wsUrl" TEXT NOT NULL,
    "hlsUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active" BOOLEAN NOT NULL,
    "lastKeyRotated" TIMESTAMP(3),

    CONSTRAINT "LiveStream_pkey" PRIMARY KEY ("muxId")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "dareMint" VARCHAR(44),
    "sender" VARCHAR(44) NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Profile" (
    "wallet" VARCHAR(44) NOT NULL,
    "displayName" TEXT,
    "avatarUrl" TEXT,
    "bio" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("wallet")
);

-- CreateIndex
CREATE INDEX "Trade_dareMint_idx" ON "Trade"("dareMint");

-- CreateIndex
CREATE INDEX "DareEvent_dareMint_idx" ON "DareEvent"("dareMint");

-- CreateIndex
CREATE INDEX "ChatMessage_dareMint_idx" ON "ChatMessage"("dareMint");

-- AddForeignKey
ALTER TABLE "Trade" ADD CONSTRAINT "Trade_dareMint_fkey" FOREIGN KEY ("dareMint") REFERENCES "Dare"("mint") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DareEvent" ADD CONSTRAINT "DareEvent_dareMint_fkey" FOREIGN KEY ("dareMint") REFERENCES "Dare"("mint") ON DELETE SET NULL ON UPDATE CASCADE;
