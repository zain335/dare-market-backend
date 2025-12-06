import { Router, Request, Response } from 'express';
import { Connection, clusterApiUrl, PublicKey, Keypair } from '@solana/web3.js';
import { WithdrawService } from '../services/withdraw-service';
import { WithdrawDareRequest } from '../types/dare';
import { ValidationError } from '../utils/dare-utils';
import { authenticatePrivyToken } from '../middleware/auth-middleware';

const router = Router();
const connection = new Connection(process.env.SOLANA_RPC_URL || clusterApiUrl('mainnet-beta'));

// Service wallet – read-only (no signing for end user)
const serviceWallet = Keypair.generate();

const makeConfig = () => ({
    feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
    tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
    darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || '1000000000'),
    darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || '100000000000')
});

// ----------------------------- WITHDRAW -------------------------------------------
const validateWithdrawRequest = (req: Request, res: Response, next: Function) => {
    const { ownerPublicKey, tokenMint } = req.body;

    // Validate owner public key
    if (!ownerPublicKey || typeof ownerPublicKey !== 'string') {
        return res.status(400).json({ error: 'Invalid owner public key' });
    }
    try { new PublicKey(ownerPublicKey); } catch { return res.status(400).json({ error: 'Invalid owner public key format' }); }

    // Validate token mint
    if (!tokenMint || typeof tokenMint !== 'string') {
        return res.status(400).json({ error: 'Invalid token mint' });
    }
    try { new PublicKey(tokenMint); } catch { return res.status(400).json({ error: 'Invalid token mint format' }); }

    next();
};

const createWithdrawService = () => new WithdrawService(connection, makeConfig(), serviceWallet);

router.post('/', authenticatePrivyToken, validateWithdrawRequest, async (req: Request, res: Response) => {
    try {
       
        const withdrawService = createWithdrawService();
        const request: WithdrawDareRequest = {
            ownerPublicKey: req.body.ownerPublicKey,
            tokenMint: req.body.tokenMint
        };

        const response = await withdrawService.withdrawFromDare(request);
        if (!response.success) {
            return res.status(400).json({ error: response.error });
        }
        res.json(response);
    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(400).json({ error: error.message });
        }
        console.error('Error generating withdraw transaction:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router; 