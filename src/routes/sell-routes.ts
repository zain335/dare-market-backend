import express from 'express';
import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { SellService } from '../services/sell-service';
import { SellTokenRequest, DareConfiguration } from '../types/dare';
import { findDareStatePDA } from '../utils/dare-utils';
import { prisma } from '../db/prisma-client';

const router = express.Router();

// Pure math function for sell calculations (no RPC calls)
function calculateSellReturnPure(
    v0: bigint,
    v1: bigint,
    reserve0: bigint,
    reserve1: bigint,
    sellAmount: bigint,
    tradeFeeBps: number
): {
    solOut: number;          // SOL before fee
    tradingFee: number;      // SOL fee
    netSol: number;          // SOL after fee (what seller receives)
    solOutLamports: bigint;  // Lamports before fee (for search mode)
} {
    const fullSol = reserve0 + v0;
    const fullTkn = reserve1 + v1;

    // Constant-product invariant
    const k = fullSol * fullTkn;
    const newFullTkn = fullTkn + sellAmount;
    const newFullSol = k / newFullTkn;
    const solOutLamports = fullSol - newFullSol;

    const feeLamports = (solOutLamports * BigInt(tradeFeeBps)) / 10000n;
    const netLamports = solOutLamports - feeLamports;

    const toSol = (lamports: bigint) => Number(lamports) / 1e9;

    return {
        solOut: toSol(solOutLamports),
        tradingFee: toSol(feeLamports),
        netSol: toSol(netLamports),
        solOutLamports
    };
}

const connection = new Connection(process.env.SOLANA_RPC_URL || 'http://localhost:8899', 'confirmed');

// Wallet used when env variable absent
const backendWallet = Keypair.generate();

// Use backend wallet as default fee recipient when env var missing
const feeRecipientEnv = process.env.FEE_RECIPIENT_ADDRESS;
const tokenProgramEnv = process.env.TOKEN_PROGRAM_ADDRESS;

const config: DareConfiguration = {
    feeRecipient: feeRecipientEnv ? new PublicKey(feeRecipientEnv) : backendWallet.publicKey,
    tokenProgram: tokenProgramEnv ? new PublicKey(tokenProgramEnv) : TOKEN_2022_PROGRAM_ID,
    darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || '1000000000'),
    darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || '100000000000')
};

const sellService = new SellService(connection, config, backendWallet);

router.post('/sell', async (req, res) => {
    try {
        const { tokenMint, sellAmount, minOut, userPublicKey } = req.body as SellTokenRequest;
        if (!tokenMint || !sellAmount || !minOut || !userPublicKey) {
            return res.status(400).json({ success: false, error: 'missing fields' });
        }

        // Check if dare is tokenless (tokenless dares cannot be traded)
        const dare = await prisma.dare.findUnique({
            where: { mint: tokenMint },
            select: { isTokenless: true }
        });

        if (dare?.isTokenless) {
            console.log('[SELL] Rejected sell for tokenless dare:', tokenMint);
            return res.status(400).json({
                success: false,
                error: 'Tokenless dares cannot be traded. This dare does not have tradable tokens.',
                errorCode: 6025 // TokenlessDareNotTradable
            });
        }

        const response = await sellService.sellTokensTransaction({ tokenMint, sellAmount, minOut, userPublicKey });
        if (!response.success) return res.status(400).json(response);
        res.json(response);
    } catch (err) {
        console.error('sell route error', err);
        res.status(500).json({ success: false, error: 'internal' });
    }
});

// GET /sell/estimate - Estimate SOL proceeds for selling tokens (sellAmount OR solLamports)
// If caller provides solLamports it will return the max token amount that can be sold while receiving at least that much SOL.
router.get('/estimate', async (req, res) => {
    try {
        const { tokenMint, sellAmount, solLamports } = req.query as any;

        if (!tokenMint || (!sellAmount && !solLamports)) {
            return res.status(400).json({
                success: false,
                error: 'Missing required query parameters: tokenMint and (sellAmount | solLamports)'
            });
        }

        // Validate parameters
        try {
            new PublicKey(tokenMint as string);
            if (sellAmount) BigInt(sellAmount as string);
            if (solLamports) BigInt(solLamports as string);
        } catch {
            return res.status(400).json({
                success: false,
                error: 'Invalid parameters'
            });
        }

        const tokenMintPubkey = new PublicKey(tokenMint as string);

        // SEARCH MODE: caller knows lamports wanted, find max tokens to sell
        if (solLamports && !sellAmount) {
            const wantLamports = BigInt(solLamports as string);

            // Single RPC round-trip for state + fee config
            const [dareStatePDA] = await findDareStatePDA(tokenMintPubkey);
            const dareStateAccount = await (sellService as any).program.account.dare.fetch(dareStatePDA);
            const configPDA = await sellService.findActualConfigPDA();
            const configAccount = await (sellService as any).program.account.configuration.fetch(configPDA);

            const v0 = BigInt(dareStateAccount.v0.toString());
            const v1 = BigInt(dareStateAccount.v1.toString());
            const reserve0 = BigInt(dareStateAccount.reserve0.toString());
            const reserve1 = BigInt(dareStateAccount.reserve1.toString());
            const tradeFeeBps = Number(configAccount.tradeFeeBps);

            // Binary-search the max tokens we can sell while still receiving ≥ wantLamports
            let lo = 1n;
            let hi = 1_000_000_000_000n; // 1T token atoms – arbitrary upper bound
            let best = 0n;

            while (lo <= hi) {
                const mid = (lo + hi) / 2n;
                const est = calculateSellReturnPure(v0, v1, reserve0, reserve1, mid, tradeFeeBps);
                if (est.solOutLamports >= wantLamports) {
                    best = mid;
                    lo = mid + 1n;
                } else {
                    hi = mid - 1n;
                }
            }

            const finalEst = calculateSellReturnPure(v0, v1, reserve0, reserve1, best, tradeFeeBps);

            return res.json({
                success: true,
                tokenMint,
                sellAmount: best.toString(),
                estimate: {
                    solOut: finalEst.solOut,
                    tradingFee: finalEst.tradingFee,
                    netSol: finalEst.netSol
                }
            });
        }

        // DIRECT MODE: sellAmount provided
        const sellAmountBN = BigInt(sellAmount as string);
        const estimate = await sellService.estimateSellReturn(tokenMintPubkey, sellAmountBN);

        res.json({
            success: true,
            tokenMint,
            sellAmount,
            estimate
        });

    } catch (error) {
        console.error('Error in sell estimate endpoint:', error);
        res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : 'Failed to estimate sell return'
        });
    }
});

export default router; 