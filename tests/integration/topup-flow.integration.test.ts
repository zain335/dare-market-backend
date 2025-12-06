import 'dotenv/config';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

import { DareCreationService } from '../../src/services/dare-creation-service';
import { TopUpService } from '../../src/services/topup-service';
import { DareConfiguration } from '../../src/types/dare';

/*
 * Integration test for the Fireblocks-based top-up flow.
 * Talks to real Fireblocks (Sandbox or Prod) – make sure FIREBLOCKS_API_KEY and FIREBLOCKS_SECRET_KEY_PATH are set.
 * Requires `solana-test-validator` (or target cluster) running on localhost:8899.
 */

describe('Integration – dare creation + Fireblocks top-up address retrieval', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');

    const backendWallet = Keypair.generate();
    const creatorWallet = Keypair.generate();

    const config: DareConfiguration = {
        feeRecipient: backendWallet.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        darePayoutMin: 1n * BigInt(1e9),   // 1 SOL
        darePayoutMax: 100n * BigInt(1e9)  // 100 SOL
    };

    // simple airdrop helper
    async function airdrop(pk: PublicKey, sol: number) {
        const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
    }

    // increase timeout for on-chain operations
    jest.setTimeout(30_000);

    const hasCreds = process.env.FIREBLOCKS_API_KEY && process.env.FIREBLOCKS_SECRET_KEY_PATH;

    beforeAll(async () => {
        if (!hasCreds) {
            console.warn('Skipping top-up flow test – Fireblocks env vars missing');
            return;
        }

        await Promise.all([
            airdrop(backendWallet.publicKey, 10),
            airdrop(creatorWallet.publicKey, 10)
        ]);


    });

    afterAll(() => {
        // nothing
    });

    it('creates a dare and retrieves its top-up deposit address', async () => {
        // ---------------- create dare -------------------------------------------------
        const creationSvc = new DareCreationService(connection, config, backendWallet);
        const createResp = await creationSvc.createDareTransaction({
            creatorPublicKey: creatorWallet.publicKey.toString(),
            ipfsCid: 'Q'.repeat(65),
            payoutSol: 2,
            openDurationHours: 3
        });
        expect(createResp.success).toBe(true);
        if (!createResp.mintAddress) throw new Error('Mint address missing from create response');

        if (!hasCreds) return; // skipped

        // ---------------- obtain Fireblocks deposit address ---------------------------
        const topupSvc = new TopUpService();
        const addrResp = await topupSvc.getDepositAddress(createResp.mintAddress);
        // DEBUG: print Fireblocks response if test is failing
        console.log('Fireblocks TopUp response:', addrResp);
        expect(addrResp.success).toBe(true);
        expect(addrResp.address).toBeDefined();
        expect(addrResp.vaultAccountId).toBeDefined();

        // Repeat call to ensure caching returns same vault ID ------------------------
        const addrRespSecond = await topupSvc.getDepositAddress(createResp.mintAddress);
        expect(addrRespSecond.vaultAccountId).toBe(addrResp.vaultAccountId);

        // ---------------- simulate webhook (should not throw) ------------------------
        await expect(topupSvc.handleWebhook({ some: 'payload' })).resolves.not.toThrow();
    });
}); 