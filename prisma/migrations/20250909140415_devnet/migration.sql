-- CreateEnum
CREATE TYPE "VotingSessionStatus" AS ENUM ('SUBMISSIONS_OPEN', 'VOTING_OPEN', 'VOTING_CLOSED', 'WINNER_SELECTED', 'DARE_CREATED', 'SUPERSEDED_BY_INSTANT_BUY');

-- CreateEnum
CREATE TYPE "InstantBuyStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VoteType" AS ENUM ('UPVOTE', 'DOWNVOTE');

-- CreateTable
CREATE TABLE "VotingSession" (
    "id" TEXT NOT NULL,
    "parentDareMint" VARCHAR(44) NOT NULL,
    "status" "VotingSessionStatus" NOT NULL DEFAULT 'SUBMISSIONS_OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submissionDeadline" TIMESTAMP(3),
    "votingDeadline" TIMESTAMP(3),
    "winnerSubmissionId" TEXT,
    "minVotesToWin" INTEGER NOT NULL DEFAULT 100,
    "votingTimeoutMins" INTEGER NOT NULL DEFAULT 10,
    "projectFunded" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "VotingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NextLevelSubmission" (
    "id" TEXT NOT NULL,
    "votingSessionId" TEXT NOT NULL,
    "submitterId" VARCHAR(44) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "rules" TEXT NOT NULL,
    "ipfsCid" VARCHAR(65),
    "proposedPayout" BIGINT NOT NULL,
    "safetyApproved" BOOLEAN NOT NULL DEFAULT false,
    "safetyCheckedAt" TIMESTAMP(3),
    "upvotes" INTEGER NOT NULL DEFAULT 0,
    "downvotes" INTEGER NOT NULL DEFAULT 0,
    "voteScore" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isStreamOnly" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "NextLevelSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionVote" (
    "id" TEXT NOT NULL,
    "votingSessionId" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "voterWallet" VARCHAR(44) NOT NULL,
    "voteType" "VoteType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubmissionVote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstantBuy" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "buyerWallet" VARCHAR(44) NOT NULL,
    "payoutLamports" BIGINT NOT NULL,
    "txSignature" VARCHAR(88),
    "status" "InstantBuyStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "InstantBuy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VotingSession_parentDareMint_key" ON "VotingSession"("parentDareMint");

-- CreateIndex
CREATE INDEX "VotingSession_parentDareMint_idx" ON "VotingSession"("parentDareMint");

-- CreateIndex
CREATE INDEX "VotingSession_status_idx" ON "VotingSession"("status");

-- CreateIndex
CREATE INDEX "NextLevelSubmission_votingSessionId_idx" ON "NextLevelSubmission"("votingSessionId");

-- CreateIndex
CREATE INDEX "NextLevelSubmission_voteScore_idx" ON "NextLevelSubmission"("voteScore");

-- CreateIndex
CREATE INDEX "NextLevelSubmission_safetyApproved_idx" ON "NextLevelSubmission"("safetyApproved");

-- CreateIndex
CREATE INDEX "NextLevelSubmission_createdAt_idx" ON "NextLevelSubmission"("createdAt");

-- CreateIndex
CREATE INDEX "SubmissionVote_votingSessionId_idx" ON "SubmissionVote"("votingSessionId");

-- CreateIndex
CREATE INDEX "SubmissionVote_submissionId_idx" ON "SubmissionVote"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "SubmissionVote_submissionId_voterWallet_key" ON "SubmissionVote"("submissionId", "voterWallet");

-- CreateIndex
CREATE INDEX "InstantBuy_submissionId_idx" ON "InstantBuy"("submissionId");

-- CreateIndex
CREATE INDEX "InstantBuy_status_idx" ON "InstantBuy"("status");

-- CreateIndex
CREATE INDEX "InstantBuy_buyerWallet_idx" ON "InstantBuy"("buyerWallet");

-- AddForeignKey
ALTER TABLE "VotingSession" ADD CONSTRAINT "VotingSession_parentDareMint_fkey" FOREIGN KEY ("parentDareMint") REFERENCES "Dare"("mint") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NextLevelSubmission" ADD CONSTRAINT "NextLevelSubmission_votingSessionId_fkey" FOREIGN KEY ("votingSessionId") REFERENCES "VotingSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionVote" ADD CONSTRAINT "SubmissionVote_votingSessionId_fkey" FOREIGN KEY ("votingSessionId") REFERENCES "VotingSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionVote" ADD CONSTRAINT "SubmissionVote_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "NextLevelSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstantBuy" ADD CONSTRAINT "InstantBuy_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "NextLevelSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
