import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, PublicKey } from '@solana/web3.js';
import { DareCreationService } from '../../src/services/dare-creation-service';
import { DareAcceptService } from '../../src/services/dare-accept-service';
import { DareConfiguration } from '../../src/types/dare';
import { TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import * as fs from 'fs';

/*
 * NOTE: This test requires that `solana-test-validator` is already running on
 * localhost:8899 before you execute `npm test`.  It performs real on-chain
 * transactions to make sure the transactions built by the service layer are
 * valid and lead to correct state transitions.
 */

describe('Integration – create + accept dare on-chain', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');

    // backend wallet acts as moderator in this test
    const backendWallet = Keypair.generate();

    // load stored owner keypair for program config
    const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
    const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

    // shared config values
    const config: DareConfiguration = {
        feeRecipient: backendWallet.publicKey,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        darePayoutMin: 1n * BigInt(1e9),  // 1 SOL (lamports)
        darePayoutMax: 100n * BigInt(1e9) // 100 SOL
    };

    // helpers --------------------------------------------------------------
    async function airdrop(pk: PublicKey, sol: number) {
        const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
    }

    // increase default timeout – chain ops may take a bit
    jest.setTimeout(30_000);

    beforeAll(async () => {
        await Promise.all([
            airdrop(backendWallet.publicKey, 20),
            airdrop(ownerKeypair.publicKey, 10)
        ]);

        // assume config already initialised; no-op
    });

    it('creates and accepts a dare successfully', async () => {
        // -------- create -----------------------------------------------
        const creationSvc = new DareCreationService(connection, config, backendWallet);
        const createResp = await creationSvc.createDareTransaction({
            creatorPublicKey: ownerKeypair.publicKey.toString(),
            ipfsCid: 'Q'.repeat(65),
            payoutSol: 2,
            openDurationHours: 3
        });
        expect(createResp.success).toBe(true);
        if (!createResp.transaction) throw new Error('No tx returned');

        // sign & send create tx
        const txCreate = Transaction.from(Buffer.from(createResp.transaction, 'base64'));
        // sign with creator
        txCreate.partialSign(ownerKeypair);
        // sign with mint key (service exposed for tests)
        const mintKeypair = Keypair.fromSecretKey(new Uint8Array(JSON.parse(createResp.mintKeypair!)));
        txCreate.partialSign(mintKeypair);
        const sigCreate = await connection.sendRawTransaction(txCreate.serialize());
        await connection.confirmTransaction(sigCreate);

        // verify on-chain state is UNVERIFIED / CLOSED using AcceptService.getDareState
        const acceptSvc = new DareAcceptService(connection, config, backendWallet);
        const stateResp1 = await acceptSvc.getDareState({ tokenMint: createResp.mintAddress! });
        expect(stateResp1.success).toBe(true);
        expect(stateResp1.dareState!.dareStatus).toBe('unverified');
        expect(stateResp1.dareState!.tradeStatus).toBe('closed');

        // -------- moderator initialisation --------------------------
        const { ModeratorService } = await import('../../src/services/moderator-service');

        // determine owner for signing (backendWallet if brand-new, otherwise ownerKeypair)
        const configPDA = (await import('../../src/utils/dare-utils')).findConfigPDA().then(r=>r[0]);
        const programInstance: any = (creationSvc as any).program;
        const cfgAccount = await programInstance.account.configuration.fetch(await configPDA);
        const onChainOwner: PublicKey = cfgAccount.owner;
        const signingOwner = onChainOwner.equals(backendWallet.publicKey) ? backendWallet : ownerKeypair;

        // create moderator account if missing
        const initModSvc = new ModeratorService(connection, config, signingOwner);
        const initModResp = await initModSvc.initializeModerator(backendWallet.publicKey);
        if (initModResp.success) {
            const txInitMod = Transaction.from(Buffer.from(initModResp.transaction!, 'base64'));
            txInitMod.partialSign(signingOwner);
            await connection.sendRawTransaction(txInitMod.serialize()).then(sig=>connection.confirmTransaction(sig));
        }

        // -------- moderate (approve) --------------------------------
        const modSvc = new ModeratorService(connection, config, backendWallet);
        const modResp = await modSvc.moderateDare(createResp.mintAddress!, true, backendWallet.publicKey);
        expect(modResp.success).toBe(true);
        const txModerate = Transaction.from(Buffer.from(modResp.transaction!, 'base64'));
        txModerate.partialSign(backendWallet);
        const sigModerate = await connection.sendRawTransaction(txModerate.serialize());
        await connection.confirmTransaction(sigModerate);

        // verify state is now OPEN after moderation
        const stateRespOpen = await acceptSvc.getDareState({ tokenMint: createResp.mintAddress! });
        expect(stateRespOpen.dareState!.dareStatus).toBe('open');
        expect(stateRespOpen.dareState!.tradeStatus).toBe('closed');

        // -------- accept ----------------------------------------------
        const acceptResp = await acceptSvc.acceptDare({
            playerPublicKey: ownerKeypair.publicKey.toString(),
            tokenMint: createResp.mintAddress!,
            isMultiAccept: false
        });
        expect(acceptResp.success).toBe(true);
        if (!acceptResp.transaction) throw new Error('No accept tx');

        const txAccept = Transaction.from(Buffer.from(acceptResp.transaction, 'base64'));
        txAccept.partialSign(ownerKeypair);
        const sigAccept = await connection.sendRawTransaction(txAccept.serialize());
        await connection.confirmTransaction(sigAccept);

        // verify state changed to ACCEPTED / OPEN
        const stateResp2 = await acceptSvc.getDareState({ tokenMint: createResp.mintAddress! });
        expect(stateResp2.success).toBe(true);
        expect(stateResp2.dareState!.dareStatus).toBe('accepted');
        expect(stateResp2.dareState!.tradeStatus).toBe('open');
        expect(stateResp2.dareState!.submitters[0]).toBe(ownerKeypair.publicKey.toString());
    });
}); 