import express from 'express';
import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { BuyService } from '../services/buy-service';
import { BuyTokenRequest, DareConfiguration } from '../types/dare';
import { findDareStatePDA } from '../utils/dare-utils';
import { prisma } from '../db/prisma-client';

const router = express.Router();

// Pure math function for bonding curve calculations (no RPC calls)
function calculateBuyCostPure(
    v0: bigint,
    v1: bigint, 
    reserve0: bigint,
    reserve1: bigint,
    buyAmount: bigint,
    tradeFeeBps: number
): {
    solRequired: number;
    tradingFee: number;
    total: number;
    totalLamports: bigint;
} {
    // Exact same math as in BuyService.estimateBuyCost
    const fullSol = reserve0 + v0;
    const fullTkn = reserve1 + v1;

    const k = fullSol * fullTkn;
    const newFullTkn = fullTkn + buyAmount;
    const newFullSol = k / newFullTkn;
    const solNeededLamports = fullSol - newFullSol;

    const feeLamports = solNeededLamports * BigInt(tradeFeeBps) / BigInt(10000);
    const totalLamports = solNeededLamports + feeLamports;

    const toNumber = (lamports: bigint) => Number(lamports) / 1e9;

    return {
        solRequired: toNumber(solNeededLamports),
        tradingFee: toNumber(feeLamports),
        total: toNumber(totalLamports),
        totalLamports
    };
}

// ---------------- dependency configuration -----------------------------
// Allow overriding via environment variables so tests can point to the local
// validator and custom fee-recipient/token-program.

const rpcUrl = process.env.SOLANA_RPC_URL || 'http://localhost:8899';
const connection = new Connection(rpcUrl, 'confirmed');

// Fee recipient key (defaults to a throw-away if not provided)
const feeRecipientStr = process.env.FEE_RECIPIENT || 'GiUyeaAkjZzBsMr16BW8SS242rh5UzGqF59BM2GT3cs3';

// Token program – "2022" by default but can be switched to the legacy SPL
const tokenProgramStr = process.env.TOKEN_PROGRAM_ID;
const resolvedTokenProgram = tokenProgramStr ? new PublicKey(tokenProgramStr) : TOKEN_2022_PROGRAM_ID;

// Default configuration (should match on-chain config)
const config: DareConfiguration = {
    feeRecipient: new PublicKey(feeRecipientStr),
    tokenProgram: resolvedTokenProgram,
    darePayoutMin: BigInt(1_000_000_000),   // 1 SOL
    darePayoutMax: BigInt(100_000_000_000), // 100 SOL
};

// Dummy wallet for backend operations (not used for signing user transactions)
const backendWallet = Keypair.generate();

// Initialize the buy service
const buyService = new BuyService(connection, config, backendWallet);

// POST /buy - Create a buy transaction for tokens
router.post('/buy', async (req, res) => {
    try {
        console.log('Buy request received:', req.body);

        // Validate required fields
        const { tokenMint, buyAmount, payCap, userPublicKey } = req.body;

        if (!tokenMint || !buyAmount || !payCap || !userPublicKey) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields: tokenMint, buyAmount, payCap, userPublicKey'
            });
        }

        // Validate numeric strings
        try {
            BigInt(buyAmount);
            BigInt(payCap);
        } catch {
            return res.status(400).json({
                success: false,
                error: 'buyAmount and payCap must be valid numeric strings'
            });
        }

        // Validate public key format
        try {
            new PublicKey(userPublicKey);
            new PublicKey(tokenMint);
        } catch {
            return res.status(400).json({
                success: false,
                error: 'Invalid public key format'
            });
        }

        // Check if dare is tokenless (tokenless dares cannot be traded)
        const dare = await prisma.dare.findUnique({
            where: { mint: tokenMint },
            select: { isTokenless: true }
        });

        if (dare?.isTokenless) {
            console.log('[BUY] Rejected buy for tokenless dare:', tokenMint);
            return res.status(400).json({
                success: false,
                error: 'Tokenless dares cannot be traded. This dare does not have tradable tokens.',
                errorCode: 6025 // TokenlessDareNotTradable
            });
        }

        const request: BuyTokenRequest = {
            tokenMint,
            buyAmount,
            payCap,
            userPublicKey
        };

        // Create the buy transaction
        const response = await buyService.buyTokensTransaction(request);

        if (response.success) {
            console.log('Buy transaction created successfully');
            console.log('- Token mint:', response.tokenMintAddress);
            console.log('- Dare state:', response.dareStateAddress);
            console.log('- User ATA:', response.userAtaAddress);
            console.log('- Estimated costs:', response.estimatedCosts);
        } else {
            console.error('Buy transaction failed:', response.error);
        }

        res.json(response);

    } catch (error) {
        console.error('Error in buy endpoint:', error);
        res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : 'Internal server error'
        });
    }
});

// -------------------------- PRICE-FIRST ENDPOINT -----------------------------
router.post('/sol', async (req, res) => {
    try {
        const { tokenMint, solLamports, userPublicKey } = req.body;
        if (!tokenMint || !solLamports || !userPublicKey) {
            return res.status(400).json({ success:false, error:'tokenMint, solLamports, userPublicKey required' });
        }
        const response = await buyService.buyForSol({ tokenMint, solLamports, userPublicKey });
        res.status(response.success ? 200 : 400).json(response);
    } catch (err:any) {
        console.error('buy/sol route error', err);
        res.status(500).json({ success:false, error:'internal' });
    }
});

// GET /buy/estimate - Estimate cost for a token purchase (buyAmount OR solLamports)
// If caller provides solLamports it will return the max token amount purchasable for that SOL.
router.get('/estimate', async (req, res) => {
    try {
        const { tokenMint, buyAmount, solLamports } = req.query as any;

        if (!tokenMint || (!buyAmount && !solLamports)) {
            return res.status(400).json({
                success: false,
                error: 'Missing required query parameters: tokenMint and (buyAmount | solLamports)'
            });
        }

        // Validate parameters
        try {
            new PublicKey(tokenMint as string);
            if (buyAmount) BigInt(buyAmount as string);
            if (solLamports) BigInt(solLamports as string);
        } catch {
            return res.status(400).json({
                success: false,
                error: 'Invalid parameters'
            });
        }

        const tokenMintPubkey = new PublicKey(tokenMint as string);

        if (solLamports && !buyAmount) {
            const cap = BigInt(solLamports as string);
            
            // OPTIMIZED: Fetch data once instead of ~80+ RPC calls
            const [dareStatePDA] = await findDareStatePDA(tokenMintPubkey);
            const dareStateAccount = await (buyService as any).program.account.dare.fetch(dareStatePDA);
            const configPDA = await (buyService as any).findActualConfigPDA();
            const configAccount = await (buyService as any).program.account.configuration.fetch(configPDA);
            
            // Extract bonding curve parameters
            const v0 = BigInt(dareStateAccount.v0);
            const v1 = BigInt(dareStateAccount.v1);
            const reserve0 = BigInt(dareStateAccount.reserve0);
            const reserve1 = BigInt(dareStateAccount.reserve1);
            const tradeFeeBps = Number(configAccount.tradeFeeBps);
            
            // OPTIMIZED: Pure math binary search (no more RPC calls)
            let low = BigInt(1);
            let high = BigInt(1_000_000_000_000n);
            let best = low;
            
            while (low <= high) {
                const mid = (low + high) / 2n;
                const cost = calculateBuyCostPure(v0, v1, reserve0, reserve1, mid, tradeFeeBps);
                if (cost.totalLamports <= cap) { 
                    best = mid; 
                    low = mid + 1n; 
                } else { 
                    high = mid - 1n; 
                }
            }
            
            const finalEst = calculateBuyCostPure(v0, v1, reserve0, reserve1, best, tradeFeeBps);
            return res.json({ 
                success: true, 
                tokenMint, 
                buyAmount: best.toString(), 
                estimate: {
                    solRequired: finalEst.solRequired,
                    tradingFee: finalEst.tradingFee,
                    total: finalEst.total
                }
            });
        }

        // default path buyAmount provided
        const buyAmountBN = BigInt(buyAmount as string);
        const estimate = await buyService.estimateBuyCost(tokenMintPubkey, buyAmountBN);
        res.json({ success: true, tokenMint, buyAmount, estimate });

    } catch (error) {
        console.error('Error in estimate endpoint:', error);
        res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : 'Failed to estimate buy cost'
        });
    }
});

// GET /buy/dare/:tokenMint - Get dare state information for a token
router.get('/buy/dare/:tokenMint', async (req, res) => {
    try {
        const { tokenMint } = req.params;

        if (!tokenMint) {
            return res.status(400).json({
                success: false,
                error: 'Missing tokenMint parameter'
            });
        }

        // Validate token mint
        try {
            new PublicKey(tokenMint);
        } catch {
            return res.status(400).json({
                success: false,
                error: 'Invalid token mint format'
            });
        }

        const tokenMintPubkey = new PublicKey(tokenMint);
        const dareInfo = await buyService.getDareStateInfo(tokenMintPubkey);

        res.json({
            success: true,
            tokenMint: tokenMint,
            dareInfo: {
                dareState: dareInfo.dareState.toString(),
                tokenProgram: dareInfo.tokenProgram.toString(),
                feeRecipient: dareInfo.feeRecipient.toString(),
                tradeFeeBps: dareInfo.tradeFeeBps,
                isActive: dareInfo.isActive
            }
        });

    } catch (error) {
        console.error('Error in dare info endpoint:', error);
        res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : 'Failed to fetch dare information'
        });
    }
});

// Global error handler to surface stack traces in tests
router.use((err: any, _req: any, res: any, _next: any) => {
  console.error('BUY-routes unhandled', err);
  res.status(500).json({ success: false, error: err?.message || String(err) });
});

export default router; 