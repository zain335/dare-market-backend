import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  Keypair,
} from "@solana/web3.js";
import { AnchorProvider, Program, Wallet, BN } from "@coral-xyz/anchor";
import path from "path";

/**
 * One-time initialiser for the DareTokens program configuration PDA.
 *
 * Usage (from workspace root):
 *   npx ts-node scripts/init-config.ts
 *
 * It expects `owner.json` (the config owner keypair) to be present in the
 * project root (same file that the tests use).
 *
 * Cluster endpoint:  http://localhost:8899  (override with SOLANA_RPC_URL env)
 */

async function main() {
  const rpc = process.env.SOLANA_RPC_URL || "http://localhost:8899";
  const connection = new Connection(rpc, "confirmed");

  // Load owner keypair that will control the config account
  const ownerKeypairPath = path.resolve(__dirname, "../owner.json");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ownerSecret: number[] = require(ownerKeypairPath);
  const owner = Keypair.fromSecretKey(new Uint8Array(ownerSecret));

  // Load IDL and construct Anchor Program helper
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const idl = require("../src/idl/dare_tokens.json");
  const provider = new AnchorProvider(
    connection,
    new Wallet(owner),
    AnchorProvider.defaultOptions()
  );
  const program = new Program(idl, provider);

  // Derive configuration PDA
  const CONFIG_PDA_SEED = Buffer.from("DARE.CONFIG");
  const [configPDA] = PublicKey.findProgramAddressSync(
    [CONFIG_PDA_SEED],
    program.programId
  );

  const alreadyExists = await connection.getAccountInfo(configPDA);
  if (alreadyExists) {
    console.log("Configuration PDA already exists at", configPDA.toBase58());
    return;
  }

  // Parameters — tune as desired
  const isEnabled = true;
  const darePayoutMin = new BN(1e9); // 1 SOL
  const darePayoutMax = new BN(100e9); // 100 SOL
  const creationFee = new BN(5e7); // 0.05 SOL in lamports
  const feeRecipient = owner.publicKey; // same as owner for dev
  const { TOKEN_PROGRAM_ID } = require("@solana/spl-token");
  const tokenProgram = TOKEN_PROGRAM_ID; // classic SPL-Token program
  const v0 = new BN(0);
  const v1 = new BN(0);
  const metadataAuthority = null; // option<Pubkey>
  const executor = owner.publicKey; // who can call migrate()
  const ipnsRoot = new Array(65).fill(0); // placeholder bytes

  const ix = await (program as any).methods
    .init(
      isEnabled,
      darePayoutMin,
      darePayoutMax,
      creationFee,
      feeRecipient,
      tokenProgram,
      v0,
      v1,
      metadataAuthority,
      executor,
      ipnsRoot
    )
    .accounts({
      config: configPDA,
      owner: owner.publicKey,
      systemProgram: SystemProgram.programId,
    })
    .instruction();

  const tx = new Transaction().add(ix);
  tx.feePayer = owner.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
  tx.sign(owner);

  const sig = await connection.sendRawTransaction(tx.serialize());
  console.log("Initialisation tx sent:", sig);
  await connection.confirmTransaction(sig, "confirmed");
  console.log("✔ Configuration initialised at", configPDA.toBase58());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
