import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, PublicKey } from '@solana/web3.js';
import supertest from 'supertest';

// Minimal happy-path price-first buy test (assumes existing dare operational)

describe('Price-first buy endpoint', () => {
  const RPC = 'http://localhost:8899';
  const conn = new Connection(RPC, 'confirmed');
  const buyer = Keypair.generate();
  let request: supertest.SuperTest<supertest.Test>; let server:any;

  // Assume a dare already exists (taken from earlier tests)
  let tokenMint = '';

  beforeAll(async () => {
    await conn.requestAirdrop(buyer.publicKey, 5 * LAMPORTS_PER_SOL);
    const { app } = await import('../../src/index');
    server = app.listen(0);
    request = supertest(server);

    // Quick create+approve helper re-uses existing flow file
    const { createAndOpenDareForTests } = await import('../helpers/dare-test-utils');
    const moderator = Keypair.generate();
    tokenMint = await createAndOpenDareForTests(request, conn, buyer, moderator);
  });

  afterAll(()=> server && server.close());

  it('buys tokens for 1 SOL', async () => {
    const resp = await request.post('/api/buy/sol').send({
      tokenMint,
      solLamports: '1000000000',          // 1 SOL
      userPublicKey: buyer.publicKey.toBase58()
    });
    expect(resp.status).toBe(200);
    expect(BigInt(resp.body.tokensOut) > 0n).toBeTruthy();

    const tx = Transaction.from(Buffer.from(resp.body.transaction,'base64'));
    tx.partialSign(buyer);
    await conn.sendRawTransaction(tx.serialize())
            .then(sig => conn.confirmTransaction(sig,'finalized'));
  });
});