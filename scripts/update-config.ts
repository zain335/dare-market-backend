import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import { AnchorProvider, Program, Wallet, BN } from '@coral-xyz/anchor';
import path from 'path';

// ------ Parameters you may tweak ------
const RPC = process.env.SOLANA_RPC_URL || 'http://localhost:8899';
const V0_LAMPORTS   = 30_000_000_000;  // 30 SOL
const V1_BASEUNITS  = 1_073_000_191_000;  // 1,073,000,191 tokens (scaled ×1000 for 9-dec)
const TRADE_FEE_BPS = 100;             // 1.00 %
// --------------------------------------

async function main() {
  const conn = new Connection(RPC, 'confirmed');

  // Load owner keypair that controls the config PDA (same as tests)
  const ownerPath = path.resolve(__dirname, '../owner.json');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const owner = Keypair.fromSecretKey(new Uint8Array(require(ownerPath)));

  // Load IDL & program
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const idl = require('../src/idl/dare_tokens.json');
  const provider = new AnchorProvider(conn, new Wallet(owner), {});
  const program = new Program(idl, provider);

  // Derive configuration PDA (same seed used everywhere)
  const CONFIG_PDA_SEED = Buffer.from('DARE.CONFIG');
  const [configPda] = PublicKey.findProgramAddressSync([CONFIG_PDA_SEED], program.programId);

  console.log('Updating configuration at', configPda.toBase58());

  await program.methods
    .setOptions(
      null,                       // new_owner
      null,                       // is_enabled
      null,                       // payout_min
      null,                       // payout_max
      null,                       // creation_fee
      null,                       // fee_recipient
      null,                       // token_program
      new BN(V0_LAMPORTS),        // v0
      new BN(V1_BASEUNITS),       // v1
      null,                       // token_player_payout
      null,                       // token_creator_payout
      null,                       // metadata_authority
      null,                       // migration_threshold
      null,                       // migration_fee
      null,                       // executor
      null,                       // ipns_root
      null,                       // fail_grace_period
      null,                       // fail_fee
      new BN(TRADE_FEE_BPS)       // trade_fee_bps
    )
    .accounts({ owner: owner.publicKey })
    .signers([owner])
    .rpc();

  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore – account namespace type limitation
  const cfg = await (program.account as any).configuration.fetch(configPda);
  console.log('New v0:', cfg.v0.toString());
  console.log('New v1:', cfg.v1.toString());
  console.log('New tradeFeeBps:', cfg.tradeFeeBps.toString());
}

main().then(()=>process.exit(0)).catch(err => { console.error(err); process.exit(1); }); 