import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, PublicKey, SystemProgram } from '@solana/web3.js';
import { BN } from '@coral-xyz/anchor';
import { DareCreationService } from '../../src/services/dare-creation-service';
import { ModeratorService } from '../../src/services/moderator-service';
import { WithdrawService } from '../../src/services/withdraw-service';
import { DareAcceptService } from '../../src/services/dare-accept-service';
import { DareConfiguration } from '../../src/types/dare';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import * as fs from 'fs';

/*
 * Integration test for the withdraw flow:
 * 1. Creates dare (owner stakes payout & mint is created)
 * 2. Moderator approves dare (state becomes OPEN)
 * 3. Sets fail_grace_period to 0 so that withdraw becomes immediately allowed
 * 4. Waits a short period to ensure openDuration elapses
 * 5. Owner withdraws funds using WithdrawService
 * 6. Verifies on-chain state transitioned to WITHDRAWN
 *
 * IMPORTANT: Requires `solana-test-validator` running locally.
 */

describe('Integration – withdraw flow', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');

    // Backend wallet (acts as moderator for approval)
    const backendWallet = Keypair.generate();

    // Load stored owner keypair that owns program config
    const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
    const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

    const config: DareConfiguration = {
        feeRecipient: backendWallet.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        darePayoutMin: 1n * BigInt(1e9),
        darePayoutMax: 100n * BigInt(1e9)
    };

    async function airdrop(pk: PublicKey, sol: number) {
        const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
    }

    jest.setTimeout(40_000);

    beforeAll(async () => {
        await Promise.all([
            airdrop(backendWallet.publicKey, 20),
            airdrop(ownerKeypair.publicKey, 10)
        ]);
    });

    it('creates, moderates and withdraws successfully', async () => {
        // -------- Create dare -----------------------------------------
        const creationSvc = new DareCreationService(connection, config, backendWallet);
        const createResp = await creationSvc.createDareTransaction({
            creatorPublicKey: ownerKeypair.publicKey.toString(),
            ipfsCid: 'Q'.repeat(65),
            payoutSol: 2,
            openDurationHours: 2 // 2 hours (min requirement 1h)
        });
        expect(createResp.success).toBe(true);
        if (!createResp.transaction) throw new Error('No transaction returned');

        // Sign & send create tx
        const txCreate = Transaction.from(Buffer.from(createResp.transaction, 'base64'));
        const mintKeypair = Keypair.fromSecretKey(new Uint8Array(JSON.parse(createResp.mintKeypair!)));
        txCreate.partialSign(ownerKeypair, mintKeypair);
        const sigCreate = await connection.sendRawTransaction(txCreate.serialize());
        await connection.confirmTransaction(sigCreate);

        const tokenMintAddr = createResp.mintAddress!;

        // -------- Moderator account initialisation if needed ---------
        const { findConfigPDA } = await import('../../src/utils/dare-utils');
        const [configPDA] = await findConfigPDA();
        const programInstance: any = (creationSvc as any).program;
        const cfgAccount = await programInstance.account.configuration.fetch(configPDA);
        const onChainOwner: PublicKey = cfgAccount.owner;
        const signingOwner = onChainOwner.equals(backendWallet.publicKey) ? backendWallet : ownerKeypair;

        const initModSvc = new ModeratorService(connection, config, signingOwner);
        const initModResp = await initModSvc.initializeModerator(backendWallet.publicKey);
        if (initModResp.success) {
            const txInitMod = Transaction.from(Buffer.from(initModResp.transaction!, 'base64'));
            txInitMod.partialSign(signingOwner);
            const sigInit = await connection.sendRawTransaction(txInitMod.serialize());
            await connection.confirmTransaction(sigInit);
        }

        // -------- Approve first so dare becomes OPEN ----------------
        const modSvc = new ModeratorService(connection, config, backendWallet);
        const approveResp = await modSvc.moderateDare(tokenMintAddr, true, backendWallet.publicKey);
        expect(approveResp.success).toBe(true);
        const txApprove = Transaction.from(Buffer.from(approveResp.transaction!, 'base64'));
        txApprove.partialSign(backendWallet);
        await connection.sendRawTransaction(txApprove.serialize()).then(sig=>connection.confirmTransaction(sig));

        // -------- Ban active dare -----------------------------------
        const dummyTokenMint = new PublicKey(tokenMintAddr);
        const [dareStatePDA] = await (await import('../../src/utils/dare-utils')).findDareStatePDA(dummyTokenMint);
        const feeRecipient = cfgAccount.feeRecipient as PublicKey;
        const { PROGRAM_ID } = await import('../../src/types/dare');
        const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
            [Buffer.from('DARE.MODERATOR'), backendWallet.publicKey.toBytes()],
            PROGRAM_ID
        );

        await programInstance.methods.banActive(false).accounts({
            moderator: backendWallet.publicKey,
            config: configPDA,
            dareState: dareStatePDA,
            feeRecipient,
            dareCreator: ownerKeypair.publicKey,
            moderatorConfig: moderatorConfigPDA,
            tokenMint: dummyTokenMint,
            systemProgram: SystemProgram.programId
        }).signers([backendWallet]).rpc();

        // -------- Switch banned -> failed immediately ----------------
        await programInstance.methods.switchBanToFailed(true).accounts({
            moderator: backendWallet.publicKey,
            config: configPDA,
            dareState: dareStatePDA,
            feeRecipient,
            dareCreator: ownerKeypair.publicKey,
            moderatorConfig: moderatorConfigPDA,
            tokenMint: dummyTokenMint,
            systemProgram: SystemProgram.programId
        }).signers([backendWallet]).rpc();

        // Set fail_grace_period to 0 via config options to allow immediate withdraw
        await programInstance.methods.setOptions(
            null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
            new BN(0), // fail_grace_period = 0
            null, null
        ).accounts({ owner: ownerKeypair.publicKey }).signers([ownerKeypair]).rpc();

        // short wait for block commitment
        await new Promise(res => setTimeout(res, 4000));

        // -------- Withdraw -------------------------------------------
        const withdrawSvc = new WithdrawService(connection, config, backendWallet);
        const withdrawReq = {
            ownerPublicKey: ownerKeypair.publicKey.toString(),
            tokenMint: tokenMintAddr
        };
        const withdrawResp = await withdrawSvc.withdrawFromDare(withdrawReq);
        expect(withdrawResp.success).toBe(true);
        if (!withdrawResp.transaction) throw new Error('No withdraw transaction');

        const txWithdraw = Transaction.from(Buffer.from(withdrawResp.transaction, 'base64'));
        txWithdraw.partialSign(ownerKeypair);
        const sigWithdraw = await connection.sendRawTransaction(txWithdraw.serialize());
        await connection.confirmTransaction(sigWithdraw);

        // -------- Verify final state ----------------------------------
        const acceptSvc = new DareAcceptService(connection, config, backendWallet);
        const finalStateResp = await acceptSvc.getDareState({ tokenMint: tokenMintAddr });
        expect(finalStateResp.success).toBe(true);
        expect(finalStateResp.dareState!.dareStatus).toBe('withdrawn');
        expect(finalStateResp.dareState!.tradeStatus).toBe('withdrawn');
    });
}); 