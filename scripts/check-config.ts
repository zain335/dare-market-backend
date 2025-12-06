import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Program, Wallet, BN } from "@coral-xyz/anchor";
import path from "path";

/**
 * Check if configuration already exists and display current settings
 */

async function main() {
  const rpc = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const connection = new Connection(rpc, "confirmed");

  // Load owner keypair
  const ownerKeypairPath = path.resolve(__dirname, "../owner.json");
  const ownerSecret: number[] = require(ownerKeypairPath);
  const owner = require("@solana/web3.js").Keypair.fromSecretKey(
    new Uint8Array(ownerSecret)
  );

  // Load IDL and construct program
  const idl = require("../src/idl/dare_tokens.json");
  const provider = new AnchorProvider(
    connection,
    new (require("@coral-xyz/anchor").Wallet)(owner),
    AnchorProvider.defaultOptions()
  );
  const program = new Program(idl, provider);

  console.log("Program ID:", program.programId.toBase58());

  // Derive configuration PDA
  const [configPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("DARE.CONFIG")],
    program.programId
  );

  console.log("Configuration PDA:", configPDA.toBase58());

  // Check if config exists
  const accountInfo = await connection.getAccountInfo(configPDA);

  if (!accountInfo) {
    console.log("❌ Configuration PDA does not exist");

    // Let's also check what accounts exist for this program
    console.log("\nChecking all program accounts...");
    try {
      const accounts = await connection.getProgramAccounts(program.programId);
      console.log(`Found ${accounts.length} accounts for this program:`);

      for (const acc of accounts.slice(0, 10)) {
        // Show first 10
        console.log(
          `  - ${acc.pubkey.toBase58()} (${acc.account.data.length} bytes)`
        );
      }

      if (accounts.length > 10) {
        console.log(`  ... and ${accounts.length - 10} more accounts`);
      }
    } catch (err: any) {
      console.log("Could not fetch program accounts:", err.message);
    }

    return;
  }

  console.log("✔ Configuration PDA exists!");
  console.log("Owner:", accountInfo.owner.toBase58());
  console.log("Data length:", accountInfo.data.length, "bytes");

  // Try to fetch the configuration data
  try {
    const configAccount = await (program.account as any).configuration.fetch(
      configPDA
    );
    console.log("\n✔ Configuration data:");
    console.log("  - Initialized:", configAccount.initialized);
    console.log("  - Enabled:", configAccount.isEnabled);
    console.log("  - Owner:", configAccount.owner.toBase58());
    console.log("  - Fee Recipient:", configAccount.feeRecipient.toBase58());
    console.log("  - Token Program:", configAccount.tokenProgram.toBase58());
    console.log(
      "  - Payout Min:",
      configAccount.darePayoutMin.toString(),
      "lamports"
    );
    console.log(
      "  - Payout Max:",
      configAccount.darePayoutMax.toString(),
      "lamports"
    );
    console.log(
      "  - Creation Fee:",
      configAccount.creationFee.toString(),
      "lamports"
    );
    console.log(
      "  - Token less Fee Bps:",
      configAccount.tokenlessFeeBps.toString(),
      "bps"
    );
    console.log("  - Fail Fee:", configAccount.failFee.toString(), "lamports");
    console.log(
      "  - wavie Creation Fee for tokenless:",
      configAccount.waiveCreationFeeForTokenless.toString()
    );
    console.log("  - Executor:", configAccount.executor.toBase58());
  } catch (err: any) {
    console.log("❌ Could not parse configuration data:", err.message);
    console.log("Raw data (first 100 bytes):", accountInfo.data.slice(0, 100));
  }
}

main().catch((err) => {
  console.error("❌ Error:", err);
  process.exit(1);
});
