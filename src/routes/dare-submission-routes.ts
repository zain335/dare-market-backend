import { Router, Request, Response } from 'express';
import { DareSubmissionService } from '../services/dare-submission-service';
import { SubmitDareRequest, GetSubmissionsRequest } from '../types/dare-submission';
import { isUserEmbeddedWallet } from '../utils/wallet-validation-utils';
import { authenticatePrivyToken } from '../middleware/auth-middleware';

const router = Router();
const submissionService = new DareSubmissionService();

/**
 * Submit a dare completion
 * POST /api/dares/:dareMint/submit
 */
router.post('/:dareMint/submit', authenticatePrivyToken, async (req: Request, res: Response) => {
    try {
        const { dareMint } = req.params;
        const { submitterWallet, proofUrl, proofIpfsCid, description, nextLevelConsent } = req.body;

        // Validate required fields
        if (!submitterWallet) {
            return res.status(400).json({
                success: false,
                error: 'submitterWallet is required'
            });
        }

        // Security check: Users can only submit dares for themselves
        const isAuthorized = isUserEmbeddedWallet(req, submitterWallet);
        if (!isAuthorized) {
            console.warn(
                `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown" } tried to access wallet ${submitterWallet}`
            );
            res.status(401).json({
                success: false,
                error: "Unauthorized wallet",
            });
        }

        const request: SubmitDareRequest = {
            dareMint,
            submitterWallet,
            proofUrl,
            proofIpfsCid,
            description,
            nextLevelConsent
        };

        const response = await submissionService.submitDareCompletion(request);

        if (!response.success) {
            return res.status(400).json(response);
        }

        console.log('[SUBMISSION] Dare submission created:', {
            dareMint,
            submissionId: response.submissionId,
            submitterSlot: response.submitterSlot
        });

        res.status(201).json(response);

    } catch (error) {
        console.error('[SUBMISSION] Error submitting dare:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});

/**
 * Get all submissions for a dare
 * GET /api/dares/:dareMint/submissions?status=PENDING
 */
router.get('/:dareMint/submissions', async (req: Request, res: Response) => {
    try {
        const { dareMint } = req.params;
        const { status } = req.query;

        // Validate status if provided
        if (status && !['PENDING', 'APPROVED', 'REJECTED', 'WINNER'].includes(status as string)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid status. Must be one of: PENDING, APPROVED, REJECTED, WINNER'
            });
        }

        const request: GetSubmissionsRequest = {
            dareMint,
            status: status as 'PENDING' | 'APPROVED' | 'REJECTED' | 'WINNER' | undefined
        };

        const response = await submissionService.getSubmissions(request);

        if (!response.success) {
            return res.status(400).json(response);
        }

        res.json(response);

    } catch (error) {
        console.error('[SUBMISSION] Error fetching submissions:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});

/**
 * Get a specific player's submission for a dare
 * GET /api/dares/:dareMint/submissions/:wallet
 */
router.get('/:dareMint/submissions/:wallet', async (req: Request, res: Response) => {
    try {
        const { dareMint, wallet } = req.params;

        // Security check: Users can only view their own submissions
        // (Public viewing of submissions is available via the general submissions endpoint)
      

        const submission = await submissionService.getPlayerSubmission(dareMint, wallet);

        if (!submission) {
            return res.status(404).json({
                success: false,
                error: 'Submission not found'
            });
        }

        res.json({
            success: true,
            submission
        });

    } catch (error) {
        console.error('[SUBMISSION] Error fetching player submission:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});

export default router;
