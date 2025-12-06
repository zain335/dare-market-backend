import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, PublicKey } from '@solana/web3.js';
import { DareAcceptService } from '../../src/services/dare-accept-service';
import { DareConfiguration } from '../../src/types/dare';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import * as fs from 'fs';
import supertest from 'supertest';
import { findDareStatePDA } from '../../src/utils/dare-utils';

/*
 * End-to-end: create → moderate → accept → buy → sell via REST routes.
 * Requires a running `solana-test-validator` on localhost:8899.
 */

describe('Integration – full buy + sell flow via API', () => {
    const connection = new Connection('http://localhost:8899', 'confirmed');

    const backendWallet = Keypair.generate(); // acts as moderator

    const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
    const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

    const config: DareConfiguration = {
        feeRecipient: backendWallet.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        darePayoutMin: 1n * BigInt(1e9),
        darePayoutMax: 100n * BigInt(1e9)
    };

    async function airdrop(pk: PublicKey, sol: number) {
        const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
    }

    jest.setTimeout(90_000);

    let request: supertest.SuperTest<supertest.Test>;
    let appServer: any;

    beforeAll(async () => {
        await Promise.all([
            airdrop(backendWallet.publicKey, 20),
            airdrop(ownerKeypair.publicKey, 15)
        ]);

        process.env.SOLANA_RPC_URL = 'http://localhost:8899';
        process.env.FEE_RECIPIENT = backendWallet.publicKey.toString();
        process.env.FEE_RECIPIENT_ADDRESS = backendWallet.publicKey.toString();
        process.env.TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID.toString();
        process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();

        const { app } = await import('../../src/index');
        appServer = app.listen(0);
        request = supertest(appServer);
    });

    afterAll(() => {
        if (appServer) appServer.close();
    });

    it('performs create → accept → buy → sell', async () => {
        /* ---------------- create ---------------- */
        const createResp = await request.post('/api/dares/create').send({
            creatorPublicKey: ownerKeypair.publicKey.toString(),
            ipfsCid: 'Qm' + 'b'.repeat(44),
            payoutSol: 2,
            openDurationHours: 3
        });
        expect(createResp.status).toBe(200);
        const createBody = createResp.body;

        const txCreate = Transaction.from(Buffer.from(createBody.transaction, 'base64'));
        txCreate.partialSign(ownerKeypair);
        txCreate.partialSign(Keypair.fromSecretKey(new Uint8Array(JSON.parse(createBody.mintKeypair))));
        const sigCreate = await connection.sendRawTransaction(txCreate.serialize());
        await connection.confirmTransaction(sigCreate, 'finalized');

        const [dareStatePda] = await findDareStatePDA(new PublicKey(createBody.mintAddress));
        for (let i = 0; i < 10; i++) {
            if (await connection.getAccountInfo(dareStatePda)) break;
            await new Promise(r => setTimeout(r, 500));
        }

        const acceptSvc = new DareAcceptService(connection, config, backendWallet);
        const preState = await acceptSvc.getDareState({ tokenMint: createBody.mintAddress });
        expect(preState.dareState!.dareStatus).toBe('unverified');

        /* ------------- moderator init + approve via API ------------- */
        const modInit = await request.post('/api/moderator/init').send({ moderatorPublicKey: backendWallet.publicKey.toString() });
        if (modInit.status === 200) {
            const tx = Transaction.from(Buffer.from(modInit.body.transaction, 'base64'));
            tx.partialSign(ownerKeypair);
            await connection.sendRawTransaction(tx.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));
        }

        const modApprove = await request.post('/api/moderator/moderate').send({
            tokenMint: createBody.mintAddress,
            isApproved: true,
            moderatorPublicKey: backendWallet.publicKey.toString()
        });
        expect(modApprove.status).toBe(200);
        const txMod = Transaction.from(Buffer.from(modApprove.body.transaction, 'base64'));
        txMod.partialSign(backendWallet);
        await connection.sendRawTransaction(txMod.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

        /* verify open */
        const openState = await acceptSvc.getDareState({ tokenMint: createBody.mintAddress });
        expect(openState.dareState!.dareStatus).toBe('open');

        /* ---------------- accept via API ---------------- */
        const acceptResp = await request.post('/api/dares/accept').send({
            playerPublicKey: ownerKeypair.publicKey.toString(),
            tokenMint: createBody.mintAddress,
            isMultiAccept: false
        });
        expect(acceptResp.status).toBe(200);
        const txAccept = Transaction.from(Buffer.from(acceptResp.body.transaction, 'base64'));
        txAccept.partialSign(ownerKeypair);
        await connection.sendRawTransaction(txAccept.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

        /* ---------------- buy via API ---------------- */
        const buyResp = await request.post('/api/buy/buy').send({
            tokenMint: createBody.mintAddress,
            buyAmount: '1',
            payCap: (5 * 1e9).toString(),
            userPublicKey: ownerKeypair.publicKey.toString()
        });
        expect(buyResp.status).toBe(200);
        const txBuy = Transaction.from(Buffer.from(buyResp.body.transaction, 'base64'));
        txBuy.partialSign(ownerKeypair);
        await connection.sendRawTransaction(txBuy.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

        /* ---------------- sell via API ---------------- */
        const sellResp = await request.post('/api/sell/sell').send({
            tokenMint: createBody.mintAddress,
            sellAmount: '1',
            minOut: '0',
            userPublicKey: ownerKeypair.publicKey.toString()
        });
        expect(sellResp.status).toBe(200);
        const txSell = Transaction.from(Buffer.from(sellResp.body.transaction, 'base64'));
        txSell.partialSign(ownerKeypair);
        await connection.sendRawTransaction(txSell.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));
    });
}); 