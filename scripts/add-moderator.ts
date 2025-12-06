import { Connection, PublicKey, Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { AnchorProvider, Program, Wallet } from '@coral-xyz/anchor';
import path from 'path';
import fs from 'fs';

/**
 * Adds the given public key as a moderator on-chain by calling `update_moderator(true)`.
 *
 * Usage (from workspace root):
 *   npx ts-node scripts/add-moderator.ts <MODERATOR_PUBKEY>
 *
 * Requirements:
 *   • owner.json — keypair of the program owner (must match `owner` in configuration PDA)
 *   • Environment variable SOLANA_RPC_URL if you want to target a non-local validator
 */
async function main() {
  const moderatorArg = process.argv[2];
  if (!moderatorArg) {
    console.error('Usage: ts-node scripts/add-moderator.ts <MODERATOR_PUBKEY>');
    process.exit(1);
  }

  let moderatorPk: PublicKey;
  try {
    moderatorPk = new PublicKey(moderatorArg);
  } catch {
    console.error('Invalid moderator public key');
    process.exit(1);
  }

  const rpc = process.env.SOLANA_RPC_URL || 'http://localhost:8899';
  const connection = new Connection(rpc, 'confirmed');

  // Load owner keypair
  const ownerKeypairPath = path.resolve(__dirname, '../owner.json');
  if (!fs.existsSync(ownerKeypairPath)) {
    console.error('owner.json not found. Place the owner keypair JSON at project root.');
    process.exit(1);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ownerSecret: number[] = require(ownerKeypairPath);
  const owner = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  // Load IDL & setup Anchor program
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const idl = require('../src/idl/dare_tokens.json');
  const provider = new AnchorProvider(connection, new Wallet(owner), AnchorProvider.defaultOptions());
  const program = new Program(idl, provider);

  // Derive PDAs -----------------------------------------------------------
  const CONFIG_PDA_SEED = Buffer.from('DARE.CONFIG');
  const [configPDA] = PublicKey.findProgramAddressSync([CONFIG_PDA_SEED], program.programId);

  const [moderatorConfigPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from('DARE.MODERATOR'), moderatorPk.toBytes()],
    program.programId
  );

  // Build instruction
  const ix = await (program as any).methods
    .updateModerator(true)
    .accounts({
      owner: owner.publicKey,
      moderator: moderatorPk,
      config: configPDA,
      moderatorConfig: moderatorConfigPDA,
      systemProgram: SystemProgram.programId
    })
    .instruction();

  // Compose transaction
  const tx = new Transaction().add(ix);
  tx.feePayer = owner.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  tx.sign(owner);

  // Send & confirm
  const sig = await connection.sendRawTransaction(tx.serialize());
  console.log('Transaction sent:', sig);
  await connection.confirmTransaction(sig, 'confirmed');
  console.log('✔ Moderator added:', moderatorPk.toBase58());
}

main().catch(err => {
  console.error(err);
  process.exit(1);
}); 