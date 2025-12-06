import { Router, Request, Response } from 'express';
import { Connection, clusterApiUrl, PublicKey, Keypair } from '@solana/web3.js';
import { NextLevelVotingService } from '../services/next-level-voting-service';
import { InstantBuyService } from '../services/instant-buy-service';
import {
    CreateVotingSessionRequest,
    CreateSubmissionRequest,
    ApproveSubmissionRequest,
    CreateVoteRequest,
    CreateInstantBuyRequest,
    ConfirmInstantBuyRequest,
    DEFAULT_SUBMISSION_DEADLINE_HOURS,
    DEFAULT_VOTING_TIMEOUT_MINS,
    DEFAULT_MIN_VOTES_TO_WIN
} from '../types/next-level-dare';
import { ValidationError } from '../utils/dare-utils';
import { convertSolToLamports } from '../utils/dare-utils';

const router = Router();
const connection = new Connection(process.env.SOLANA_RPC_URL || 'http://localhost:8899', 'confirmed');

// Create a wallet for the service (only used for reading data, not signing transactions)
const serviceWallet = Keypair.generate();

// Helper to make DareConfiguration objects
const makeConfig = () => ({
    feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
    tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
    darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || '1000000000'),
    darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || '100000000000')
});

// Factory helpers for services
const createVotingService = () => new NextLevelVotingService(connection, makeConfig(), serviceWallet);
const createInstantBuyService = () => new InstantBuyService(connection, makeConfig(), serviceWallet);

// ---------- Validation Middleware ----------

const validateWalletAddress = (address: string, fieldName: string) => {
    if (!address || typeof address !== 'string') {
        throw new ValidationError(`Invalid ${fieldName}`);
    }
    try {
        new PublicKey(address);
    } catch {
        throw new ValidationError(`Invalid ${fieldName} format`);
    }
};

const validateIPFSCid = (cid: string) => {
    if (!cid || typeof cid !== 'string') {
        throw new ValidationError('Invalid IPFS CID');
    }
    if (!cid.match(/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[A-Za-z2-7]{58}|[A-Za-z2-7]{59})$/)) {
        throw new ValidationError('Invalid IPFS CID format');
    }
};

const validatePayout = (payoutSol: number) => {
    if (!payoutSol || typeof payoutSol !== 'number' || payoutSol <= 0) {
        throw new ValidationError('Invalid payout amount');
    }
    
    const darePayoutMin = parseFloat(process.env.DARE_PAYOUT_MIN || '1000000000') / 1000000000;
    const darePayoutMax = parseFloat(process.env.DARE_PAYOUT_MAX || '100000000000') / 1000000000;
    
    if (payoutSol < darePayoutMin || payoutSol > darePayoutMax) {
        throw new ValidationError(`Payout must be between ${darePayoutMin} and ${darePayoutMax} SOL`);
    }
};

// ---------- Voting Session Routes ----------

// Create voting session (typically called after dare completion)
router.post('/sessions', async (req: Request, res: Response) => {
    try {
        const {
            parentDareMint,
            submissionDeadlineHours = DEFAULT_SUBMISSION_DEADLINE_HOURS,
            votingTimeoutMins = DEFAULT_VOTING_TIMEOUT_MINS,
            minVotesToWin = DEFAULT_MIN_VOTES_TO_WIN
        }: CreateVotingSessionRequest = req.body;

        validateWalletAddress(parentDareMint, 'parent dare mint');

        const votingService = createVotingService();
        const response = await votingService.createVotingSession({
            parentDareMint,
            submissionDeadlineHours,
            votingTimeoutMins,
            minVotesToWin
        });

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error creating voting session:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get voting session details
router.get('/sessions/:sessionId', async (req: Request, res: Response) => {
    try {
        const { sessionId } = req.params;

        if (!sessionId) {
            return res.status(400).json({ error: 'Session ID is required' });
        }

        const votingService = createVotingService();
        const response = await votingService.getVotingSession(sessionId);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        console.error('Error fetching voting session:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get active voting sessions
router.get('/sessions', async (req: Request, res: Response) => {
    try {
        const votingService = createVotingService();
        const sessions = await votingService.getActiveVotingSessions();
        
        res.json({ 
            success: true, 
            sessions: sessions.filter(s => s.success).map(s => s.votingSession) 
        });

    } catch (error) {
        console.error('Error fetching active voting sessions:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ---------- Submission Routes ----------

// Create submission
router.post('/submissions', async (req: Request, res: Response) => {
    try {
        const {
            votingSessionId,
            submitterId,
            title,
            description,
            rules,
            ipfsCid,
            proposedPayoutSol,
            isStreamOnly = false
        }: CreateSubmissionRequest = req.body;

        // Validation
        if (!votingSessionId) {
            return res.status(400).json({ error: 'Voting session ID is required' });
        }

        if (!title || !description || !rules) {
            return res.status(400).json({ error: 'Title, description, and rules are required' });
        }

        validateWalletAddress(submitterId, 'submitter wallet');
        if (ipfsCid) {
            validateIPFSCid(ipfsCid);
        }
        validatePayout(proposedPayoutSol);

        const votingService = createVotingService();
        const response = await votingService.createSubmission({
            votingSessionId,
            submitterId,
            title,
            description,
            rules,
            ipfsCid,
            proposedPayoutLamports: convertSolToLamports(proposedPayoutSol),
            isStreamOnly
        });

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error creating submission:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get submissions for a session
router.get('/sessions/:sessionId/submissions', async (req: Request, res: Response) => {
    try {
        const { sessionId } = req.params;
        const { sortBy } = req.query as { sortBy?: 'newest' | 'most-votes' };

        const votingService = createVotingService();
        const response = await votingService.getVotingSession(sessionId);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        // Sort submissions based on query parameter
        let submissions = response.votingSession?.submissions || [];
        if (sortBy === 'newest') {
            submissions = submissions.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } else {
            submissions = submissions.sort((a, b) => b.voteScore - a.voteScore);
        }

        res.json({
            success: true,
            submissions,
            sortBy: sortBy || 'most-votes'
        });

    } catch (error) {
        console.error('Error fetching submissions:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get submissions by parent dare mint (for frontend)
router.get('/submissions/by-dare/:parentDareMint', async (req: Request, res: Response) => {
    try {
        const { parentDareMint } = req.params;
        const { sortBy } = req.query as { sortBy?: 'newest' | 'most-votes' };

        validateWalletAddress(parentDareMint, 'parent dare mint');

        const votingService = createVotingService();
        const response = await votingService.getSubmissionsByParentDare(
            parentDareMint, 
            sortBy || 'most-votes'
        );

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json({
            success: true,
            submissions: response.submissions || [],
            votingSession: response.votingSession,
            sortBy: sortBy || 'most-votes'
        });

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error fetching submissions by parent dare:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Approve submission (moderator only)
router.patch('/submissions/:submissionId/safety-approve', async (req: Request, res: Response) => {
    try {
        const { submissionId } = req.params;
        const { moderatorPublicKey }: ApproveSubmissionRequest = req.body;

        validateWalletAddress(moderatorPublicKey, 'moderator public key');

        const votingService = createVotingService();
        const response = await votingService.approveSubmission(submissionId, moderatorPublicKey);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error approving submission:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ---------- Voting Routes ----------

// Cast vote
router.post('/votes', async (req: Request, res: Response) => {
    try {
        const {
            submissionId,
            voterWallet,
            voteType
        }: CreateVoteRequest = req.body;

        if (!submissionId || !voteType) {
            return res.status(400).json({ error: 'Submission ID and vote type are required' });
        }

        if (!['UPVOTE', 'DOWNVOTE'].includes(voteType)) {
            return res.status(400).json({ error: 'Vote type must be UPVOTE or DOWNVOTE' });
        }

        validateWalletAddress(voterWallet, 'voter wallet');

        const votingService = createVotingService();
        const response = await votingService.createVote(submissionId, voterWallet, voteType);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error creating vote:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get voting results
router.get('/sessions/:sessionId/results', async (req: Request, res: Response) => {
    try {
        const { sessionId } = req.params;

        const votingService = createVotingService();
        const response = await votingService.getVotingResults(sessionId);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        console.error('Error fetching voting results:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ---------- Instant Buy Routes ----------

// Create instant buy
router.post('/instant-buy', async (req: Request, res: Response) => {
    try {
        const {
            submissionId,
            buyerWallet,
            payoutSol,
            newSubmission
        }: CreateInstantBuyRequest = req.body;

        if (!submissionId || !buyerWallet || !payoutSol) {
            return res.status(400).json({ error: 'Submission ID, buyer wallet, and payout are required' });
        }

        validateWalletAddress(buyerWallet, 'buyer wallet');
        validatePayout(payoutSol);

        if (newSubmission) {
            validateIPFSCid(newSubmission.ipfsCid);
        }

        const instantBuyService = createInstantBuyService();
        const response = await instantBuyService.createInstantBuy({
            submissionId,
            buyerWallet,
            payoutLamports: convertSolToLamports(payoutSol)
        });

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error creating instant buy:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Confirm instant buy with transaction signature
router.post('/instant-buy/:instantBuyId/confirm', async (req: Request, res: Response) => {
    try {
        const { instantBuyId } = req.params;
        const { txSignature }: ConfirmInstantBuyRequest = req.body;

        if (!txSignature) {
            return res.status(400).json({ error: 'Transaction signature is required' });
        }

        const instantBuyService = createInstantBuyService();
        const response = await instantBuyService.confirmInstantBuy(instantBuyId, txSignature);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        console.error('Error confirming instant buy:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Get instant buy status
router.get('/instant-buy/:instantBuyId', async (req: Request, res: Response) => {
    try {
        const { instantBuyId } = req.params;

        const instantBuyService = createInstantBuyService();
        const response = await instantBuyService.getInstantBuyStatus(instantBuyId);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        console.error('Error fetching instant buy status:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// Cancel instant buy
router.delete('/instant-buy/:instantBuyId', async (req: Request, res: Response) => {
    try {
        const { instantBuyId } = req.params;
        const { buyerWallet } = req.body;

        if (!buyerWallet) {
            return res.status(400).json({ error: 'Buyer wallet is required' });
        }

        validateWalletAddress(buyerWallet, 'buyer wallet');

        const instantBuyService = createInstantBuyService();
        const response = await instantBuyService.cancelInstantBuy(instantBuyId, buyerWallet);

        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }

        res.json(response);

    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error canceling instant buy:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router;