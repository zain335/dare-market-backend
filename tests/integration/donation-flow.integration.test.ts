import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import supertest from 'supertest';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import fs from 'fs';

/*
 * This test spins up the express server (same process) and hits the real
 * /api/donate endpoint to request an unsigned SOL transfer transaction.  It
 * then signs that transaction with the donor keypair, submits it to the local
 * validator and asserts that the lamports actually moved.
 *
 * Requires:
 *   – `solana-test-validator` running on localhost:8899 before `npm test`
 */

describe('Integration – donation transfer flow', () => {
  const connection = new Connection('http://localhost:8899', 'confirmed');

  const donor = Keypair.generate();       // will send donations
  const creator = Keypair.generate();     // dare creator
  const moderator = Keypair.generate();   // approves dare
  const player = Keypair.generate();      // participant

  // config owner keypair (matches on-chain)
  const ownerSecret: number[] = JSON.parse(fs.readFileSync('owner.json', 'utf-8'));
  const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  async function airdrop(pk: PublicKey, sol: number) {
    const sig = await connection.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
  }

  // allow enough time for multiple on-chain confirmations
  jest.setTimeout(120_000);

  let request: supertest.SuperTest<supertest.Test>;
  let appServer: any;

  beforeAll(async () => {
    // fund donor and creator with SOL
    await Promise.all([
      airdrop(donor.publicKey, 3),
      airdrop(creator.publicKey, 3),
      airdrop(moderator.publicKey, 2),
      airdrop(player.publicKey, 1)
    ]);

    // env so backend uses local validator & config values
    process.env.SOLANA_RPC_URL = 'http://localhost:8899';
    process.env.FEE_RECIPIENT = donor.publicKey.toString();
    process.env.FEE_RECIPIENT_ADDRESS = donor.publicKey.toString();
    process.env.TOKEN_PROGRAM_ID = TOKEN_PROGRAM_ID.toString();
    process.env.TOKEN_PROGRAM_ADDRESS = TOKEN_PROGRAM_ID.toString();

    const { app } = await import('../../src/index');
    appServer = app.listen(0);
    request = supertest(appServer);

    // ------- create dare ---------------------------
    const createResp = await request.post('/api/dares/create').send({
      creatorPublicKey: creator.publicKey.toString(),
      ipfsCid: 'Qm' + 'b'.repeat(44),
      payoutSol: 1,
      openDurationHours: 2
    });
    if (createResp.status !== 200 || !createResp.body.success) {
      throw new Error('Failed to create dare: ' + JSON.stringify(createResp.body));
    }
    const { transaction: createTxB64, mintKeypair: mintStr, mintAddress } = createResp.body;
    const txCreate = Transaction.from(Buffer.from(createTxB64, 'base64'));
    txCreate.partialSign(creator);
    const mintKp = Keypair.fromSecretKey(new Uint8Array(JSON.parse(mintStr)));
    txCreate.partialSign(mintKp);
    const sigCreate = await connection.sendRawTransaction(txCreate.serialize());
    await connection.confirmTransaction(sigCreate, 'finalized');

    // ---------- init moderator (donor acts as moderator) ---------------
    const initModResp = await request.post('/api/moderator/init').send({
      moderatorPublicKey: moderator.publicKey.toString()
    });
    if (initModResp.status === 200 && initModResp.body.transaction) {
      const txInit = Transaction.from(Buffer.from(initModResp.body.transaction, 'base64'));
      // Needs owner signature (config owner)
      txInit.partialSign(ownerKeypair);
      const sigInit = await connection.sendRawTransaction(txInit.serialize());
      await connection.confirmTransaction(sigInit, 'finalized');
    }

    // ---------- moderate dare (approve) -------------------------------
    const modResp = await request.post('/api/moderator/moderate').send({
      tokenMint: mintAddress,
      isApproved: true,
      moderatorPublicKey: moderator.publicKey.toString()
    });
    if (modResp.status === 200 && modResp.body.transaction) {
      const txMod = Transaction.from(Buffer.from(modResp.body.transaction, 'base64'));
      // sign with moderator only (required signer)
      txMod.partialSign(moderator);
      const sigMod = await connection.sendRawTransaction(txMod.serialize());
      await connection.confirmTransaction(sigMod, 'finalized');
    }

    // -------- accept dare --------------------------
    const acceptResp = await request.post('/api/dares/accept').send({
      playerPublicKey: player.publicKey.toString(),
      tokenMint: mintAddress,
      isMultiAccept: false
    });
    if (acceptResp.status !== 200 || !acceptResp.body.success) {
      throw new Error('Failed to accept dare: ' + JSON.stringify(acceptResp.body));
    }
    const txAccept = Transaction.from(Buffer.from(acceptResp.body.transaction, 'base64'));
    txAccept.partialSign(player);
    const sigAccept = await connection.sendRawTransaction(txAccept.serialize());
    await connection.confirmTransaction(sigAccept, 'finalized');
  });

  afterAll(() => {
    if (appServer) appServer.close();
  });

  it('builds, signs and submits donation tx successfully', async () => {
    const beforeDonor = await connection.getBalance(donor.publicKey);
    const beforeRecipient = await connection.getBalance(player.publicKey);

    const donateResp = await request.post('/api/donate').send({
      donorPublicKey: donor.publicKey.toString(),
      recipientPublicKey: player.publicKey.toString(),
      amountSol: 1
    });
    expect(donateResp.status).toBe(200);
    const body = donateResp.body;
    console.log('Donation response:', body);
    expect(body.success).toBe(true);
    expect(body.transaction).toBeDefined();

    const tx = Transaction.from(Buffer.from(body.transaction, 'base64'));
    tx.partialSign(donor);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, 'finalized');

    // tell backend to confirm donation
    await request.post('/api/donate/confirm').send({ donationId: body.donationId, txSignature: sig });

    const afterDonor = await connection.getBalance(donor.publicKey);
    const afterRecipient = await connection.getBalance(player.publicKey);

    expect(afterDonor).toBeLessThan(beforeDonor - 0.9 * LAMPORTS_PER_SOL); // allow fee wiggle
    expect(afterRecipient).toBeGreaterThanOrEqual(beforeRecipient + 1 * LAMPORTS_PER_SOL - 5000);
  });

  it('donates SOL to dare participant', async () => {
    const amountSol = 0.5;
    const beforeBal = await connection.getBalance(player.publicKey);

    const donateResp = await request.post('/api/donate').send({
      donorPublicKey: donor.publicKey.toString(),
      recipientPublicKey: player.publicKey.toString(),
      amountSol
    });
    expect(donateResp.status).toBe(200);
    const body = donateResp.body;
    console.log('Second donation response:', body);
    expect(body.success).toBe(true);

    const tx = Transaction.from(Buffer.from(body.transaction, 'base64'));
    tx.partialSign(donor);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, 'finalized');

    await request.post('/api/donate/confirm').send({ donationId: body.donationId, txSignature: sig });

    const afterBal = await connection.getBalance(player.publicKey);
    expect(afterBal).toBeGreaterThanOrEqual(beforeBal + amountSol * LAMPORTS_PER_SOL - 5000);
  });
});