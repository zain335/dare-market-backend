import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import supertest from 'supertest';
import { prisma } from '../../src/db/prisma-client';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import fs from 'fs';

/**
 * This test creates one dare, then performs 3 identical buys (0.1 SOL each)
 * to demonstrate how v0 / v1 make the price go up and candles update.
 *
 * It does **not** assert exact math (that belongs to unit-tests). It just
 * checks that:
 *   1. three Trade rows are persisted
 *   2. one Candle row exists whose close price (c) > open price (o)
 */

describe('Bonding-curve candles', () => {
  const conn = new Connection('http://localhost:8899', 'confirmed');

  const creator   = Keypair.generate();
  const moderator = Keypair.generate();
  const player    = Keypair.generate();
  const buyer     = Keypair.generate();

  const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
  const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  jest.setTimeout(120_000);

  let request: supertest.SuperTest<supertest.Test>;
  let server: any;
  let dareMint = '';

  async function airdrop(pk: PublicKey, sol: number) {
    const sig = await conn.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, 'finalized');
  }

  beforeAll(async () => {
    await Promise.all([
      airdrop(creator.publicKey, 3),
      airdrop(moderator.publicKey, 1),
      airdrop(player.publicKey, 1),
      airdrop(buyer.publicKey, 2)
    ]);

    process.env.SOLANA_RPC_URL = 'http://localhost:8899';
    process.env.FEE_RECIPIENT_ADDRESS = creator.publicKey.toString();
    process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();

    const { app } = await import('../../src/index');
    const { startRealtimeServer } = await import('../../src/realtime/realtime-server');
    server = app.listen(0);
    startRealtimeServer(server);
    request = supertest(server);

    // 1. Create dare through API
    const createResp = await request.post('/api/dares/create').send({
      creatorPublicKey: creator.publicKey.toString(),
      ipfsCid: 'Qm' + 'c'.repeat(44),
      payoutSol: 1,
      openDurationHours: 2
    });
    if (!createResp.body.success) throw new Error('create failed');
    const { transaction: txB64, mintKeypair, mintAddress } = createResp.body;
    dareMint = mintAddress;
    const tx = Transaction.from(Buffer.from(txB64, 'base64'));
    tx.partialSign(creator);
    tx.partialSign(Keypair.fromSecretKey(new Uint8Array(JSON.parse(mintKeypair))));
    const sig = await conn.sendRawTransaction(tx.serialize());
    await conn.confirmTransaction(sig, 'finalized');

    // 2. Let indexer pick up dare and create DB row
    await new Promise(r => setTimeout(r, 2000));
    const dare = await prisma.dare.findUnique({ where: { mint: dareMint } });
    expect(dare).not.toBeNull();

    // ---- moderator init ----
    const initResp = await request.post('/api/moderator/init').send({ moderatorPublicKey: moderator.publicKey.toString() });
    if (initResp.body.transaction) {
      const txInit = Transaction.from(Buffer.from(initResp.body.transaction, 'base64'));
      txInit.partialSign(ownerKeypair);
      const sigInit = await conn.sendRawTransaction(txInit.serialize());
      await conn.confirmTransaction(sigInit, 'finalized');
    }

    // ---- approve dare ----
    const modResp = await request.post('/api/moderator/moderate').send({
      tokenMint: dareMint,
      isApproved: true,
      moderatorPublicKey: moderator.publicKey.toString()
    });
    if (modResp.body.transaction) {
      const txMod = Transaction.from(Buffer.from(modResp.body.transaction, 'base64'));
      txMod.partialSign(moderator);
      const sigMod = await conn.sendRawTransaction(txMod.serialize());
      await conn.confirmTransaction(sigMod, 'finalized');
    }

    // ---- player accept ----
    const accResp = await request.post('/api/dares/accept').send({
      playerPublicKey: player.publicKey.toString(),
      tokenMint: dareMint,
      isMultiAccept: false
    });
    const txAcc = Transaction.from(Buffer.from(accResp.body.transaction, 'base64'));
    txAcc.partialSign(player);
    const sigAcc = await conn.sendRawTransaction(txAcc.serialize());
    await conn.confirmTransaction(sigAcc, 'finalized');
  });

  afterAll(async () => {
    server?.close();
    await prisma.$disconnect();
  });

  async function tokensForOneSol(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) { 
      let est = await request.get('/api/buy/estimate')
        .query({ tokenMint: dareMint, solLamports: '1000000000' }); // 1 SOL cap
      console.log('EST status', est.status);
      console.log('EST text  ', est.text);
      if (est.body?.success) {
        return est.body.buyAmount as string;
      }
      console.warn('estimate attempt', attempt + 1, 'failed', est.body);
      await new Promise(r => setTimeout(r, 1000));
    }
    throw new Error('estimate failed after 5 retries');

  }



  it('performs 3 buys and records candles', async () => {
    const buyBody = {
      tokenMint: dareMint,
      buyAmount: await tokensForOneSol(),
      payCap: '1000000000',
      userPublicKey: buyer.publicKey.toString()
    };

    for (let i = 0; i < 3; i++) {
      const resp = await request.post('/api/buy/buy').send(buyBody);
      const tx   = Transaction.from(Buffer.from(resp.body.transaction, 'base64'));
      tx.partialSign(buyer);
      const sig = await conn.sendRawTransaction(tx.serialize());
    await conn.confirmTransaction(sig, 'finalized');
      // give realtime server a moment to process logs and DB upserts
      await new Promise(r => setTimeout(r, 1500));
    }

    // check DB: 3 trades saved
    const trades = await prisma.trade.findMany({ where: { dareMint } });
    expect(trades.length).toBe(3);

    // one candle row with c > o
    const candle = await prisma.candle.findFirst({ where: { mint: dareMint } });
    expect(candle).not.toBeNull();
    if (candle) {
      console.log('Candle:', candle);
      expect(candle.c > candle.o).toBe(true);
    }
  });
});