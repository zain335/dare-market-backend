import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, PublicKey } from '@solana/web3.js';
import { DareAcceptService } from '../../src/services/dare-accept-service';
import { DareConfiguration } from '../../src/types/dare';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import * as fs from 'fs';
import supertest from 'supertest';
import { findDareStatePDA } from '../../src/utils/dare-utils';
// routes will be imported dynamically after env vars are set

/*
 * NOTE: This test requires that `solana-test-validator` is already running on
 * localhost:8899 before you execute `npm test`.  It performs real on-chain
 * transactions to make sure the transactions built by the service layer are
 * valid and lead to correct state transitions.
 */

describe('Integration – create + accept + buy dare on-chain', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');

    // backend wallet acts as moderator in this test
    const backendWallet = Keypair.generate();

    // load stored owner keypair for program config and acting user
    const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
    const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

    // shared config values – must match on-chain configuration
    const config: DareConfiguration = {
        feeRecipient: backendWallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        darePayoutMin: 1n * BigInt(1e9),  // 1 SOL (lamports)
        darePayoutMax: 100n * BigInt(1e9) // 100 SOL
    };

    // helpers --------------------------------------------------------------
    async function airdrop(pk: PublicKey, sol: number) {
        const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
    }

    // increase default timeout – chain ops may take a bit
    jest.setTimeout(60_000);

    let request: supertest.SuperTest<supertest.Test>;
    let appServer: any;

    beforeAll(async () => {
        await Promise.all([
            airdrop(backendWallet.publicKey, 20),
            airdrop(ownerKeypair.publicKey, 15)
        ]);

        // export env vars so the REST routes pick up the local cluster & config
        process.env.SOLANA_RPC_URL = 'http://localhost:8899';
        process.env.FEE_RECIPIENT = backendWallet.publicKey.toString();
        process.env.FEE_RECIPIENT_ADDRESS = backendWallet.publicKey.toString();
        process.env.TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID.toString();
        process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();

        // Start the actual server (same process) so we hit the real endpoints
        const { app } = await import('../../src/index');
        appServer = app.listen(0); // let OS choose free port
        request = supertest(appServer);
    });

    afterAll(async () => {
        if (appServer) {
            appServer.close();
        }
    });

    it('creates, accepts and allows token buying successfully', async () => {
        // -------- create via API --------------------------------------
        const createApiResp = await request.post('/api/dares/create').send({
            creatorPublicKey: ownerKeypair.publicKey.toString(),
            ipfsCid: 'Qm' + 'a'.repeat(44),
            payoutSol: 2,
            openDurationHours: 3
        });

        expect(createApiResp.status).toBe(200);
        const createResp = createApiResp.body;
        expect(createResp.success).toBe(true);
        if (!createResp.transaction) throw new Error('No create tx returned');

        // sign & send create tx
        const txCreate = Transaction.from(Buffer.from(createResp.transaction, 'base64'));
        // sign with creator
        txCreate.partialSign(ownerKeypair);
        // sign with mint key (service exposed for tests only!)
        const mintKeypair = Keypair.fromSecretKey(new Uint8Array(JSON.parse(createResp.mintKeypair!)));
        txCreate.partialSign(mintKeypair);
        const sigCreate = await connection.sendRawTransaction(txCreate.serialize());
        // Wait until the transaction is fully finalised so the dare-state PDA exists
        await connection.confirmTransaction(sigCreate, 'finalized');

        // Poll until the dare state account actually exists (guard against RPC race)
        const [dareStatePDA] = await findDareStatePDA(new PublicKey(createResp.mintAddress!));
        for (let i = 0; i < 10; i++) {
            const acc = await connection.getAccountInfo(dareStatePDA);
            if (acc) break;
            await new Promise(r => setTimeout(r, 500));
        }

        // verify on-chain state is UNVERIFIED / CLOSED
        const acceptSvc = new DareAcceptService(connection, config, backendWallet);
        const stateResp1 = await acceptSvc.getDareState({ tokenMint: createResp.mintAddress! });
        expect(stateResp1.success).toBe(true);
        expect(stateResp1.dareState!.dareStatus).toBe('unverified');
        expect(stateResp1.dareState!.tradeStatus).toBe('closed');

        // ---------------- moderator initialisation via API -----------------
        // Init moderator (may no-op if already initialised)
        const modInitResp = await request.post('/api/moderator/init').send({
            moderatorPublicKey: backendWallet.publicKey.toString()
        });
        if (modInitResp.status === 200) {
            const txInit = Transaction.from(Buffer.from(modInitResp.body.transaction, 'base64'));
            // Needs owner signature; sign with ownerKeypair
            txInit.partialSign(ownerKeypair);
            await connection.sendRawTransaction(txInit.serialize()).then(sig=>connection.confirmTransaction(sig, 'finalized'));
        }

        // -------- moderate (approve) via API ---------------------------
        const modApproveResp = await request.post('/api/moderator/moderate').send({
            tokenMint: createResp.mintAddress!,
            isApproved: true,
            moderatorPublicKey: backendWallet.publicKey.toString()
        });
        expect(modApproveResp.status).toBe(200);
        const txModerate = Transaction.from(Buffer.from(modApproveResp.body.transaction, 'base64'));
        txModerate.partialSign(backendWallet);
        const sigModerate = await connection.sendRawTransaction(txModerate.serialize());
        await connection.confirmTransaction(sigModerate, 'finalized');

        // verify state is now OPEN after moderation
        const stateRespOpen = await acceptSvc.getDareState({ tokenMint: createResp.mintAddress! });
        expect(stateRespOpen.dareState!.dareStatus).toBe('open');
        expect(stateRespOpen.dareState!.tradeStatus).toBe('closed');

        // -------- accept via API --------------------------------------
        const acceptApiResp = await request.post('/api/dares/accept').send({
            playerPublicKey: ownerKeypair.publicKey.toString(),
            tokenMint: createResp.mintAddress!,
            isMultiAccept: false
        });
        if (acceptApiResp.status !== 200) {
            // Print the error payload to help diagnose why the accept failed
            // eslint-disable-next-line no-console
            console.error('Accept API error:', acceptApiResp.body);
        }
        expect(acceptApiResp.status).toBe(200);
        const acceptResp = acceptApiResp.body;
        expect(acceptResp.success).toBe(true);
        if (!acceptResp.transaction) throw new Error('No accept tx returned');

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

        // -------- buy via API -----------------------------------------
        const buyApiResp = await request.post('/api/buy/buy').send({
            tokenMint: createResp.mintAddress!,
            buyAmount: '1',
            payCap: (5 * 1e9).toString(),
            userPublicKey: ownerKeypair.publicKey.toString()
        });
        expect(buyApiResp.status).toBe(200);
        const buyResp = buyApiResp.body;

        // simple assertion – token mint address matches
        expect(buyResp.tokenMintAddress).toBe(createResp.mintAddress!);
    });
}); 