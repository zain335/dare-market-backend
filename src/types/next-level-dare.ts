import { PublicKey } from '@solana/web3.js';

// ---------- Voting Session Types ----------

export interface CreateVotingSessionRequest {
    parentDareMint: string;
    submissionDeadlineHours?: number; // Default 24 hours
    votingTimeoutMins?: number; // Default 10 minutes
    minVotesToWin?: number; // Default 100
}

export interface CreateVotingSessionResponse {
    success: boolean;
    votingSession?: {
        id: string;
        parentDareMint: string;
        status: string;
        submissionDeadline: string;
        minVotesToWin: number;
        votingTimeoutMins: number;
    };
    error?: string;
}

export interface GetVotingSessionResponse {
    success: boolean;
    votingSession?: {
        id: string;
        parentDareMint: string;
        status: string;
        createdAt: string;
        submissionDeadline?: string;
        votingDeadline?: string;
        winnerSubmissionId?: string;
        minVotesToWin: number;
        votingTimeoutMins: number;
        projectFunded: boolean;
        submissions: NextLevelSubmissionInfo[];
    };
    error?: string;
}

// ---------- Submission Types ----------

export interface CreateSubmissionRequest {
    votingSessionId: string;
    submitterId: string;
    title: string;
    description: string;
    rules: string;
    ipfsCid?: string; // Optional now
    proposedPayoutSol: number;
    isStreamOnly?: boolean;
}

export interface CreateSubmissionResponse {
    success: boolean;
    submission?: {
        id: string;
        votingSessionId: string;
        submitterId: string;
        title: string;
        description: string;
        rules: string;
        ipfsCid?: string;
        proposedPayout: string; // lamports as string
        safetyApproved: boolean;
        upvotes: number;
        downvotes: number;
        voteScore: number;
        isStreamOnly: boolean;
    };
    error?: string;
}

export interface NextLevelSubmissionInfo {
    id: string;
    submitterId: string;
    title: string;
    description: string;
    rules: string;
    ipfsCid?: string;
    proposedPayout: string; // lamports as string
    proposedPayoutSol: number; // converted for display
    safetyApproved: boolean;
    upvotes: number;
    downvotes: number;
    voteScore: number;
    createdAt: string;
    isStreamOnly: boolean;
}

export interface ApproveSubmissionRequest {
    submissionId: string;
    moderatorPublicKey: string;
}

export interface ApproveSubmissionResponse {
    success: boolean;
    submission?: {
        id: string;
        safetyApproved: boolean;
        safetyCheckedAt: string;
    };
    error?: string;
}

// ---------- Voting Types ----------

export interface CreateVoteRequest {
    submissionId: string;
    voterWallet: string;
    voteType: 'UPVOTE' | 'DOWNVOTE';
}

export interface CreateVoteResponse {
    success: boolean;
    vote?: {
        id: string;
        submissionId: string;
        voterWallet: string;
        voteType: string;
        createdAt: string;
    };
    submission?: {
        upvotes: number;
        downvotes: number;
        voteScore: number;
    };
    sessionUpdate?: {
        status: string;
        winnerSubmissionId?: string;
    };
    error?: string;
}

export interface GetVotingResultsResponse {
    success: boolean;
    results?: {
        sessionId: string;
        status: string;
        submissions: Array<{
            id: string;
            submitterId: string;
            upvotes: number;
            downvotes: number;
            voteScore: number;
            safetyApproved: boolean;
        }>;
        winner?: {
            submissionId: string;
            voteScore: number;
            winMethod: 'THRESHOLD_REACHED' | 'TIME_EXPIRED';
        };
    };
    error?: string;
}

// ---------- Instant Buy Types ----------

export interface CreateInstantBuyRequest {
    submissionId: string;
    buyerWallet: string;
    payoutSol: number; // Must be 1.5x previous dare
    // Optional: New submission data if not using existing submission
    newSubmission?: {
        ipfsCid: string;
        isStreamOnly?: boolean;
    };
}

export interface CreateInstantBuyResponse {
    success: boolean;
    instantBuy?: {
        id: string;
        submissionId: string;
        buyerWallet: string;
        payoutLamports: string;
        status: string;
        createdAt: string;
    };
    transaction?: string; // Base64 serialized transaction for funding
    estimatedCosts?: {
        payoutAmount: number;
        total: number;
    };
    error?: string;
}

export interface ConfirmInstantBuyRequest {
    instantBuyId: string;
    txSignature: string;
}

export interface ConfirmInstantBuyResponse {
    success: boolean;
    instantBuy?: {
        id: string;
        status: string;
        confirmedAt: string;
    };
    createdDare?: {
        mintAddress: string;
        dareStateAddress: string;
    };
    error?: string;
}

export interface GetInstantBuyStatusResponse {
    success: boolean;
    instantBuy?: {
        id: string;
        submissionId: string;
        buyerWallet: string;
        payoutLamports: string;
        status: string;
        createdAt: string;
        confirmedAt?: string;
        txSignature?: string;
    };
    error?: string;
}

// ---------- Enums ----------

export enum VotingSessionStatus {
    SUBMISSIONS_OPEN = 'SUBMISSIONS_OPEN',
    VOTING_OPEN = 'VOTING_OPEN',
    VOTING_CLOSED = 'VOTING_CLOSED',
    WINNER_SELECTED = 'WINNER_SELECTED',
    DARE_CREATED = 'DARE_CREATED',
    SUPERSEDED_BY_INSTANT_BUY = 'SUPERSEDED_BY_INSTANT_BUY'
}

export enum VoteType {
    UPVOTE = 'UPVOTE',
    DOWNVOTE = 'DOWNVOTE'
}

export enum InstantBuyStatus {
    PENDING = 'PENDING',
    CONFIRMED = 'CONFIRMED',
    FAILED = 'FAILED',
    CANCELLED = 'CANCELLED'
}

// ---------- Validation Constants ----------

export const DEFAULT_SUBMISSION_DEADLINE_HOURS = 24;
export const DEFAULT_VOTING_TIMEOUT_MINS = 10;
export const DEFAULT_MIN_VOTES_TO_WIN = 100;
export const INSTANT_BUY_MULTIPLIER = 1.5;

// ---------- Internal Service Types ----------

export interface VotingSessionCreateData {
    parentDareMint: string;
    submissionDeadlineHours: number;
    votingTimeoutMins: number;
    minVotesToWin: number;
}

export interface SubmissionCreateData {
    votingSessionId: string;
    submitterId: string;
    title: string;
    description: string;
    rules: string;
    ipfsCid?: string;
    proposedPayoutLamports: bigint;
    isStreamOnly: boolean;
}

export interface InstantBuyCreateData {
    submissionId: string;
    buyerWallet: string;
    payoutLamports: bigint;
    txSignature?: string;
}