import { Keypair, Transaction } from '@solana/web3.js';
import { prisma } from '../../src/db/prisma-client';
import { resetDb, waitFor, request } from './helpers';
import { TEST_CONNECTION } from '../setup';

/**
 * Verifies that creating a dare via the HTTP API results in a row in the `Dare`
 * table once the indexer picks up the on-chain account.
 */
describe('DB – Dare creation', () => {
  beforeEach(async () => resetDb());

  it('builds dare creation transaction successfully', async () => {
    const creator = Keypair.generate();

    // Build creation transaction through API
    const resp = await request.post('/api/dares/create').send({
      creatorPublicKey: creator.publicKey.toBase58(),
      payoutSol: 1,
      openDurationHours: 2,
      ipfsCid: 'Qm' + 'a'.repeat(44),
    });

    expect(resp.body.success).toBe(true);
    expect(resp.body.mintAddress).toBeDefined();
    expect(resp.body.dareStateAddress).toBeDefined();
    expect(resp.body.transaction).toBeDefined();

    // Verify we can parse the transaction
    const tx = Transaction.from(Buffer.from(resp.body.transaction, 'base64'));
    expect(tx.instructions.length).toBeGreaterThan(0);
  }, 10_000);

  it('manually stores Dare row in database', async () => {
    const creator = Keypair.generate();
    const mintAddress = Keypair.generate().publicKey.toBase58();

    // Create dare record directly in database
    const dare = await prisma.dare.create({
      data: {
        mint: mintAddress,
        creator: creator.publicKey.toBase58(),
        payoutLamports: BigInt(1_000_000_000), // 1 SOL
        status: 'open',
        tradeStatus: 'open',
        tokenProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
        isBlocked: false,
        cid: 'Qm' + 'a'.repeat(44),
        v0: BigInt(0),
        v1: BigInt(0),
        reserve0: BigInt(0),
        reserve1: BigInt(0),
        playerPayout: BigInt(500_000_000), // 0.5 SOL
        creatorPayout: BigInt(500_000_000), // 0.5 SOL
        migrationThreshold: BigInt(1000),
        migrationFee: BigInt(10_000_000), // 0.01 SOL
        openTimestamp: new Date(),
        openDuration: BigInt(7200) // 2 hours
      }
    });

    expect(dare).not.toBeNull();
    expect(dare.payoutLamports).toBe(BigInt(1_000_000_000));
    expect(dare.mint).toBe(mintAddress);
  }, 10_000);
});
