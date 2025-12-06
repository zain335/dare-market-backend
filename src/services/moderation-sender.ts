import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { DareConfiguration } from "../types/dare";
import { ModeratorService } from "./moderator-service";
import { findDareStatePDA, formatDareStatusFromAnchor } from "../utils/dare-utils";

export interface SendModerateApproveOptions {
  readonly connection: Connection;
  readonly config: DareConfiguration;
  readonly tokenMint: string; // base58 mint
  readonly moderatorPublicKey: PublicKey; // from env MODERATOR_PK
  readonly moderatorSecretPath?: string; // optional override path to secret json
}

export interface SendModerateApproveResult {
  readonly success: boolean;
  readonly signature?: string;
  readonly error?: string;
}

/**
 * Build the moderation-approve transaction using ModeratorService
 * and send it using moderator.json private key.
 */
export async function sendModerateApprove(
  opts: SendModerateApproveOptions
): Promise<SendModerateApproveResult> {
  try {
    const { connection, config, tokenMint, moderatorPublicKey } = opts;

    const serviceWallet = Keypair.generate();
    const svc = new ModeratorService(connection, config, serviceWallet);

    // NEW: Verify on-chain status is unverified before proceeding
    try {
      const mintPk = new PublicKey(tokenMint);
      const [darePda] = await findDareStatePDA(mintPk);
      const dareAcc: any = await (svc as any).program.account.dare.fetch(darePda);
      const dareStatus = formatDareStatusFromAnchor(dareAcc.dareStatus);
      if (dareStatus !== "unverified") {
        return { success: false, error: `dare status is ${dareStatus}, expected unverified` };
      }
    } catch (stateErr) {
      const msg = stateErr instanceof Error ? stateErr.message : String(stateErr);
      return { success: false, error: `failed to verify dare status: ${msg}` };
    }

    const built = await svc.moderateDare(tokenMint, true, moderatorPublicKey);
    if (!built.success || !built.transaction) {
      return { success: false, error: built.error || "failed to build tx" };
    }

    // Resolve moderator secret path
    const secretPath = opts.moderatorSecretPath || "../../moderator.json";
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const secretArr: number[] = require(secretPath);
    const secret = new Uint8Array(secretArr);
    const moderatorKp = Keypair.fromSecretKey(secret);

    const raw = Buffer.from(built.transaction, "base64");
    const tx = Transaction.from(raw);

    // Ensure fee payer and recent blockhash
    if (!tx.feePayer) {
      tx.feePayer = moderatorKp.publicKey;
    }
    const { blockhash } = await connection.getLatestBlockhash();
    tx.recentBlockhash = blockhash;

    tx.sign(moderatorKp);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, "confirmed");

    return { success: true, signature: sig };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    return { success: false, error: err };
  }
}

/**
 * Build the moderation-reject transaction using ModeratorService
 * and send it using moderator.json private key. This censors the dare.
 */
export async function sendModerateReject(
  opts: SendModerateApproveOptions
): Promise<SendModerateApproveResult> {
  try {
    const { connection, config, tokenMint, moderatorPublicKey } = opts;

    const serviceWallet = Keypair.generate();
    const svc = new ModeratorService(connection, config, serviceWallet);

    // Verify on-chain status is unverified before proceeding
    try {
      const mintPk = new PublicKey(tokenMint);
      const [darePda] = await findDareStatePDA(mintPk);
      const dareAcc: any = await (svc as any).program.account.dare.fetch(darePda);
      const dareStatus = formatDareStatusFromAnchor(dareAcc.dareStatus);
      if (dareStatus !== "unverified") {
        return { success: false, error: `dare status is ${dareStatus}, expected unverified` };
      }
    } catch (stateErr) {
      const msg = stateErr instanceof Error ? stateErr.message : String(stateErr);
      return { success: false, error: `failed to verify dare status: ${msg}` };
    }

    const built = await svc.moderateDare(tokenMint, false, moderatorPublicKey);
    if (!built.success || !built.transaction) {
      return { success: false, error: built.error || "failed to build tx" };
    }

    // Resolve moderator secret path
    const secretPath = opts.moderatorSecretPath || "../../moderator.json";
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const secretArr: number[] = require(secretPath);
    const secret = new Uint8Array(secretArr);
    const moderatorKp = Keypair.fromSecretKey(secret);

    const raw = Buffer.from(built.transaction, "base64");
    const tx = Transaction.from(raw);

    // Ensure fee payer and recent blockhash
    if (!tx.feePayer) {
      tx.feePayer = moderatorKp.publicKey;
    }
    const { blockhash } = await connection.getLatestBlockhash();
    tx.recentBlockhash = blockhash;

    tx.sign(moderatorKp);
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, "confirmed");

    return { success: true, signature: sig };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    return { success: false, error: err };
  }
}
