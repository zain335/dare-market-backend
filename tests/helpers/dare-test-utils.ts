import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import supertest from 'supertest';

/**
 * Creates a new dare via REST, moderates it (approve) and accepts it with the
 * given player wallet so it becomes tradeable. Returns the token mint string.
 */
import { AnchorProvider, Program, Wallet, BN } from '@coral-xyz/anchor';
import idl from '../../src/idl/dare_tokens.json';

async function ensureConfig(connection: Connection) {
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('DARE.CONFIG')], new PublicKey((idl as any).address));
  if (await connection.getAccountInfo(pda)) return; // already exists

  const ownerKeypair = Keypair.fromSecretKey(new Uint8Array(require('../../owner.json')));
  const provider = new AnchorProvider(connection, new Wallet(ownerKeypair), AnchorProvider.defaultOptions());
  const program  = new Program(idl as any, provider);
  const tx = await (program as any).methods.init(
      true, new BN(1e9), new BN(100e9), new BN(5e7), ownerKeypair.publicKey,
      (await import('@solana/spl-token')).TOKEN_PROGRAM_ID,
      new BN(0), new BN(0), null, ownerKeypair.publicKey, new Array(65).fill(0)
    ).accounts({ config: pda, owner: ownerKeypair.publicKey, systemProgram: PublicKey.default }).instruction();
  const t = new Transaction().add(tx);
  t.feePayer = ownerKeypair.publicKey;
  t.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  t.sign(ownerKeypair);
  await connection.sendRawTransaction(t.serialize()).then(sig=>connection.confirmTransaction(sig,'confirmed'));
}

export async function createAndOpenDareForTests(
  request: supertest.SuperTest<supertest.Test>,
  connection: Connection,
  player: Keypair,
  moderator: Keypair
): Promise<string> {
  // ensure program config exists -----------------------------------------
  await ensureConfig(connection);

  // --- CREATE -----------------------------------------------------------
  const create = await request.post('/api/dares/create').send({
    creatorPublicKey  : player.publicKey.toBase58(),
    ipfsCid           : 'Qm' + 'a'.repeat(44),
    payoutSol         : 1,
    openDurationHours : 2
  });
  if (create.status !== 200) throw new Error('create failed ' + JSON.stringify(create.body));
  const { transaction: txB64, mintKeypair, mintAddress } = create.body;
  const tx = Transaction.from(Buffer.from(txB64,'base64'));
  tx.partialSign(player);
  tx.partialSign(Keypair.fromSecretKey(new Uint8Array(JSON.parse(mintKeypair))));
  await connection.sendRawTransaction(tx.serialize())
                .then(sig => connection.confirmTransaction(sig,'finalized'));

  // --- MODERATOR INIT (idempotent) -------------------------------------
  await request.post('/api/moderator/init').send({ moderatorPublicKey: moderator.publicKey.toBase58() });

  // --- APPROVE ----------------------------------------------------------
  const approve = await request.post('/api/moderator/moderate').send({
    tokenMint: mintAddress,
    isApproved: true,
    moderatorPublicKey: moderator.publicKey.toBase58()
  });
  if (approve.status !== 200) throw new Error('moderate failed');
  const txMod = Transaction.from(Buffer.from(approve.body.transaction,'base64'));
  txMod.partialSign(moderator);
  await connection.sendRawTransaction(txMod.serialize())
                .then(sig => connection.confirmTransaction(sig,'finalized'));

  // --- ACCEPT -----------------------------------------------------------
  const accept = await request.post('/api/dares/accept').send({
    playerPublicKey: player.publicKey.toBase58(),
    tokenMint: mintAddress,
    isMultiAccept: false
  });
  if (accept.status !== 200) throw new Error('accept failed');
  const txAcc = Transaction.from(Buffer.from(accept.body.transaction,'base64'));
  txAcc.partialSign(player);
  await connection.sendRawTransaction(txAcc.serialize())
                .then(sig => connection.confirmTransaction(sig,'finalized'));

  return mintAddress as string;
}
