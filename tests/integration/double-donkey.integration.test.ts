import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import supertest from 'supertest';
import WebSocket from 'ws';
import fs from 'fs';

/*
 * Integration: verifies Double-Donkey WebSocket emits once bonding-curve completion ≥ 10 %.
 * Requires running `solana-test-validator` on localhost:8899.
 */

describe('Integration – Double-Donkey WebSocket', () => {
  const RPC_URL = 'http://localhost:8899';
  const connection = new Connection(RPC_URL, 'confirmed');

  const backendWallet = Keypair.generate(); // moderator / fee recipient
  const creator = Keypair.generate();       // dare creator / buyer

  // owner keypair (program authority) – same file used in other integration tests
  const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
  const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  async function airdrop(pk: PublicKey, sol: number) {
    const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
  }

  jest.setTimeout(60_000); // Reduced from 180s to 60s

  let request: supertest.SuperTest<supertest.Test>;
  let server: any;
  let ws: WebSocket;

  beforeAll(async () => {
    await Promise.all([
      airdrop(backendWallet.publicKey, 20),
      airdrop(creator.publicKey, 20),
      airdrop(ownerKeypair.publicKey, 20)
    ]);

    // env vars for backend
    process.env.SOLANA_RPC_URL = RPC_URL;
    process.env.FEE_RECIPIENT_ADDRESS = backendWallet.publicKey.toString();
    process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();
    process.env.DONKEY_PCT = '10'; // trigger at 10 %
    process.env.PROGRAM_ID = 'GdTe7NFrM9y8mZLA7ie3YtTpqWg5RM1s4c8k2yXPDq5H';

    const { app } = await import('../../src/index');
    server = app.listen(0);
    const { attachDoubleDonkeyWs } = await import('../../src/realtime/double-donkey-hub');
    attachDoubleDonkeyWs(server);
    request = supertest(server);
  });

  afterAll(async () => {
    // Properly close WebSocket connection
    if (ws) {
      ws.close();
      // Wait for WebSocket to close
      await new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
        } else {
          ws.once('close', () => resolve());
        }
      });
    }
    
    // Properly close server
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('emits donkey event when curve ≥ 10 %', async () => {
    /* ---------- open WS first ---------- */
    const port = (server.address() as any).port;
    const wsUrl = `ws://localhost:${port}/double-donkey`;

    const events: any[] = [];
    ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => {
      ws.once('open', () => resolve());
    });
    ws.on('message', (data) => {
      events.push(JSON.parse(data.toString()));
    });

    /* ---------- bootstrap config (moderator init) ---------- */
    const modInitResp = await request.post('/api/moderator/init').send({ moderatorPublicKey: backendWallet.publicKey.toString() });
    if (modInitResp.status === 200) {
      const t = Transaction.from(Buffer.from(modInitResp.body.transaction, 'base64'));
      t.partialSign(ownerKeypair); // program owner must sign
      await connection.sendRawTransaction(t.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));
    } else {
      console.error('MOD_INIT ERROR', modInitResp.body);
      throw new Error('config init failed');
    }

    /* ---------- create dare via API ---------- */
    const createResp = await request.post('/api/dares/create').send({
      creatorPublicKey: creator.publicKey.toString(),
      ipfsCid: 'Qm' + 'c'.repeat(44),
      payoutSol: 1,
      openDurationHours: 2
    });
    if (createResp.status !== 200) {
      console.error('CREATE ERROR', createResp.body);
    }
    expect(createResp.status).toBe(200);
    const { transaction: txB64, mintKeypair, mintAddress } = createResp.body;
    const tx = Transaction.from(Buffer.from(txB64, 'base64'));
    tx.partialSign(creator);
    tx.partialSign(Keypair.fromSecretKey(new Uint8Array(JSON.parse(mintKeypair))));
    await connection.sendRawTransaction(tx.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

    /* ---------- moderator approve ---------- */
    const modApprove = await request.post('/api/moderator/moderate').send({
      tokenMint: mintAddress,
      isApproved: true,
      moderatorPublicKey: backendWallet.publicKey.toString()
    });
    const txMod = Transaction.from(Buffer.from(modApprove.body.transaction, 'base64'));
    txMod.partialSign(backendWallet);
    await connection.sendRawTransaction(txMod.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

    /* ---------- accept dare ---------- */
    const acceptResp = await request.post('/api/dares/accept').send({
      playerPublicKey: creator.publicKey.toString(),
      tokenMint: mintAddress,
      isMultiAccept: false
    });
    const txAcc = Transaction.from(Buffer.from(acceptResp.body.transaction, 'base64'));
    txAcc.partialSign(creator);
    await connection.sendRawTransaction(txAcc.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

    /* ---------- perform multiple buys until donkey event ---------- */
    for (let i = 0; i < 20; i++) {
      const buyResp = await request.post('/api/buy/buy').send({
        tokenMint: mintAddress,
        buyAmount: '3000000000000',   // 3,000,000 tokens per buy (6-dec)
        payCap: '5000000000',    // 5 SOL max
        userPublicKey: creator.publicKey.toString()
      });
      if (!buyResp.body.success) continue;
      const txBuy = Transaction.from(Buffer.from(buyResp.body.transaction, 'base64'));
      txBuy.partialSign(creator);
      await connection.sendRawTransaction(txBuy.serialize()).then(sig => connection.confirmTransaction(sig, 'finalized'));

      await new Promise(r => setTimeout(r, 500));
      if (events.some(e => e.type === 'doubleDonkey' && e.mint === mintAddress)) break;
    }

    // wait up to extra 5s for event
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && !events.some(e => e.type === 'doubleDonkey' && e.mint === mintAddress)) {
      await new Promise(r => setTimeout(r, 250));
    }

    const ev = events.find(e => e.type === 'doubleDonkey' && e.mint === mintAddress);
    expect(ev).toBeDefined();
    expect(ev.pct).toBeGreaterThanOrEqual(10);
  });
});
