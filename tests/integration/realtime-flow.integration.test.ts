import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import supertest from 'supertest';
import WebSocket from 'ws';
import { prisma } from '../../src/db/prisma-client';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import fs from 'fs';

// This test ensures a DareTrade log reaches the realtime WebSocket gateway
// and is forwarded to clients.

describe('Realtime WS – trade broadcast', () => {
  const connection = new Connection('http://localhost:8899', 'confirmed');

  const creator = Keypair.generate();
  const moderator = Keypair.generate();
  const player = Keypair.generate();
  const buyer = Keypair.generate();

  const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
  const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  async function airdrop(pk: PublicKey, sol: number) {
    const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
  }

  jest.setTimeout(120_000); // Increased timeout for blockchain operations

  let request: supertest.SuperTest<supertest.Test>;
  let server: any;
  let ws: WebSocket;
  let dareMint: string;

  let tradeReceived = false;

  beforeAll(async () => {
    await Promise.all([
      airdrop(creator.publicKey, 3),
      airdrop(moderator.publicKey, 1),
      airdrop(player.publicKey, 1),
      airdrop(buyer.publicKey, 1)
    ]);

    process.env.SOLANA_RPC_URL = 'http://localhost:8899';
    process.env.FEE_RECIPIENT_ADDRESS = creator.publicKey.toString();
    process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();

    const { app } = await import('../../src/index');
    const { startRealtimeServer } = await import('../../src/realtime/realtime-server');
    server = app.listen(0);
    startRealtimeServer(server);
    request = supertest(server);

    // ----- create dare -----
    const createResp = await request.post('/api/dares/create').send({
      creatorPublicKey: creator.publicKey.toString(),
      ipfsCid: 'Qm' + 'c'.repeat(44),
      payoutSol: 1,
      openDurationHours: 2
    });
    if (!createResp.body.success) throw new Error('create failed');
    const { transaction: createTxB64, mintKeypair: mintStr, mintAddress } = createResp.body;
    dareMint = mintAddress;
    const txCreate = Transaction.from(Buffer.from(createTxB64, 'base64'));
    txCreate.partialSign(creator);
    const mintKp = Keypair.fromSecretKey(new Uint8Array(JSON.parse(mintStr)));
    txCreate.partialSign(mintKp);
    const sigCreate = await connection.sendRawTransaction(txCreate.serialize());

    await connection.confirmTransaction(sigCreate, 'finalized');

    // insert minimal Dare row so Trade FK passes
    await prisma.dare.create({
      data: {
        mint: mintAddress,
        creator: creator.publicKey.toString(),
        payoutLamports: BigInt(1_000_000_000), // 1 SOL
        status: 'open',
        tradeStatus: 'open',
        tokenProgram: TOKEN_PROGRAM_ID.toString(),
        createdAt: new Date(),
        isBlocked: false,
        cid: 'Qm' + '0'.repeat(44),
        v0: BigInt(0),
        v1: BigInt(0),
        reserve0: BigInt(0),
        reserve1: BigInt(0),
        submitter0: null,
        submitter1: null,
        submitter2: null,
        playerPayout: BigInt(0),
        creatorPayout: BigInt(0),
        migrationThreshold: BigInt(0),
        migrationFee: BigInt(0),
        openTimestamp: new Date(),
        openDuration: BigInt(7200)
      }
    });

    // init moderator
    const initModResp = await request.post('/api/moderator/init').send({ moderatorPublicKey: moderator.publicKey.toString() });
    if (initModResp.body.transaction) {
      const txInit = Transaction.from(Buffer.from(initModResp.body.transaction, 'base64'));
      txInit.partialSign(ownerKeypair);
      const sigInit = await connection.sendRawTransaction(txInit.serialize());
      await connection.confirmTransaction(sigInit, 'finalized');
    }

    // approve dare
    const modResp = await request.post('/api/moderator/moderate').send({
      tokenMint: mintAddress,
      isApproved: true,
      moderatorPublicKey: moderator.publicKey.toString()
    });
    if (modResp.body.transaction) {
      const txMod = Transaction.from(Buffer.from(modResp.body.transaction, 'base64'));
      txMod.partialSign(moderator);
      const sigMod = await connection.sendRawTransaction(txMod.serialize());
      await connection.confirmTransaction(sigMod, 'finalized');
    }

    // accept dare
    const acceptResp = await request.post('/api/dares/accept').send({
      playerPublicKey: player.publicKey.toString(),
      tokenMint: mintAddress,
      isMultiAccept: false
    });
    const txAccept = Transaction.from(Buffer.from(acceptResp.body.transaction, 'base64'));
    txAccept.partialSign(player);
    const sigAccept = await connection.sendRawTransaction(txAccept.serialize());
    await connection.confirmTransaction(sigAccept, 'finalized');

    // ---------------- realtime ws ----------------
    const address: any = server.address();
    ws = new WebSocket(`ws://127.0.0.1:${address.port}/realtime`);
    await new Promise(res => ws.on('open', res));
    ws.on('message', data => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'trade' && msg.mint === mintAddress) {
          tradeReceived = true;
        }
      } catch {}
    });

    // Perform a buy via REST
    const buyBody = {
      tokenMint: mintAddress,
      buyAmount: '100000000', // 0.1 tokens (9-dec)
      payCap: '1000000000',   // 1 SOL cap
      userPublicKey: buyer.publicKey.toString()
    };
    const buyResp = await request.post('/api/buy/buy').send(buyBody);
    console.log('BUY-status', buyResp.status);
    console.log('BUY-text', buyResp.text);
    console.log('BUY-json', buyResp.body);
    if (!buyResp.body.transaction) throw new Error('buy failed');
    const buyTx = Transaction.from(Buffer.from(buyResp.body.transaction, 'base64'));
    buyTx.partialSign(buyer);
    const sigBuy = await connection.sendRawTransaction(buyTx.serialize());
    await connection.confirmTransaction(sigBuy, 'finalized');

    // wait up to 5 seconds for trade message
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('no trade message')), 5000);
      const int = setInterval(() => {
        if (tradeReceived) { clearTimeout(t); clearInterval(int); res(null); }
      }, 200);
    });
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
    
    // Disconnect Prisma
    await prisma.$disconnect();
  });

  it('receives trade via websocket', async () => {
    expect(tradeReceived).toBe(true);

    // verify trade persisted in DB (poll up to 3s)
    const deadline = Date.now() + 3000;
    let tradeRecord: any = null;
    while (Date.now() < deadline && !tradeRecord) {
      tradeRecord = await prisma.trade.findFirst({ where: { dareMint } });
      if (!tradeRecord) await new Promise(r => setTimeout(r, 200));
    }
    expect(tradeRecord).not.toBeNull();
  });
}); 