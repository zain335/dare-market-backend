import { Connection, PublicKey } from "@solana/web3.js";
import { prisma } from "../db/prisma-client";
import { checkDonkey } from "../services/donkey-store";
import { getMetadataFromIpfs } from "../services/ipfs-service";
import {
  sendModerateApprove,
  sendModerateReject,
} from "../services/moderation-sender";
import { moderateDareMetadata } from "../services/moderation-service";
import { NotificationService } from "../services/notification-service";
import { DareConfiguration, PROGRAM_ID } from "../types/dare";

// Raw parsing functions - no Anchor, no Borsh, just bytes
function parseU64(data: Buffer, offset: number): bigint {
  return data.readBigUInt64LE(offset);
}

function parseU32(data: Buffer, offset: number): number {
  return data.readUInt32LE(offset);
}

function parsePubkey(data: Buffer, offset: number): string {
  return new PublicKey(data.subarray(offset, offset + 32)).toBase58();
}

function parseBool(data: Buffer, offset: number): boolean {
  return data[offset] === 1;
}

function parseOptionPubkey(
  data: Buffer,
  offset: number
): { value: string | null; bytesRead: number } {
  const tag = data[offset];
  if (tag === 0) {
    return { value: null, bytesRead: 1 };
  }
  const pubkey = parsePubkey(data, offset + 1);
  return { value: pubkey, bytesRead: 1 + 32 };
}

function parseOptionU64(
  data: Buffer,
  offset: number
): { value: bigint | null; bytesRead: number } {
  const tag = data[offset];
  if (tag === 0) {
    return { value: null, bytesRead: 1 };
  }
  const value = parseU64(data, offset + 1);
  return { value, bytesRead: 1 + 8 };
}

function parseOptionEnumByte(
  data: Buffer,
  offset: number
): { value: number | null; bytesRead: number } {
  const tag = data[offset];
  if (tag === 0) {
    return { value: null, bytesRead: 1 };
  }
  const variant = data[offset + 1];
  return { value: variant, bytesRead: 2 };
}

function parseDareStatus(data: Buffer, offset: number): string {
  const variant = data[offset];
  // Based on enum: unverified=0, censored=1, open=2, accepted=3, completed=4, failed=5, withdrawn=6
  const statuses = [
    "unverified",
    "censored",
    "open",
    "accepted",
    "completed",
    "failed",
    "withdrawn",
  ];
  return statuses[variant] || "open";
}

function parseTradeStatus(data: Buffer, offset: number): string {
  const variant = data[offset];
  // Based on enum: closed=0, open=1, migrationRequired=2, migrated=3, banned=4, withdrawn=5
  const statuses = [
    "closed",
    "open",
    "migrationRequired",
    "migrated",
    "banned",
    "withdrawn",
  ];
  return statuses[variant] || "open";
}

// Account discriminators
const DISCRIMINATORS = {
  configuration: [192, 79, 172, 30, 21, 173, 25, 43],
  dare: [99, 27, 218, 204, 253, 181, 17, 54],
};

function getAccountType(data: Buffer): string | null {
  if (data.length < 8) return null;

  const disc = Array.from(data.subarray(0, 8));

  if (JSON.stringify(disc) === JSON.stringify(DISCRIMINATORS.configuration)) {
    return "configuration";
  }
  if (JSON.stringify(disc) === JSON.stringify(DISCRIMINATORS.dare)) {
    return "dare";
  }

  return null;
}

async function parseAndSaveConfig(data: Buffer) {
  try {
    // Skip discriminator (8 bytes), then parse fields
    let offset = 8;

    const initialized = parseBool(data, offset);
    offset += 1;
    const owner = parsePubkey(data, offset);
    offset += 32;
    const isEnabled = parseBool(data, offset);
    offset += 1;
    const darePayoutMin = parseU64(data, offset);
    offset += 8;
    const darePayoutMax = parseU64(data, offset);
    offset += 8;
    const creationFee = parseU64(data, offset);
    offset += 8;
    const feeRecipient = parsePubkey(data, offset);
    offset += 32;
    const tokenProgram = parsePubkey(data, offset);
    offset += 32;

    await prisma.config.upsert({
      where: { id: 1 },
      update: {
        isEnabled,
        payoutMin: darePayoutMin,
        payoutMax: darePayoutMax,
        creationFee,
        feeRecipient,
        tokenProgram,
        tradeFeeBps: 100, // Constant value
        updatedSlot: BigInt(0),
      },
      create: {
        id: 1,
        isEnabled,
        payoutMin: darePayoutMin,
        payoutMax: darePayoutMax,
        creationFee,
        feeRecipient,
        tokenProgram,
        tradeFeeBps: 100, // Constant value
        updatedSlot: BigInt(0),
      },
    });
  } catch (error) {
    console.error("[BACKFILL] Error parsing config:", error);
  }
}

async function parseAndSaveDare(data: Buffer, connection: Connection) {
  try {
    // Parse according to the actual IDL structure
    let offset = 8; // Skip discriminator

    const creator = parsePubkey(data, offset);
    offset += 32;
    const payoutAmount = parseU64(data, offset);
    offset += 8;

    // Parse dareStatus (enum - 1 byte)
    const dareStatus = parseDareStatus(data, offset);
    offset += 1;
    // Parse tradeStatus (enum - 1 byte)
    const tradeStatus = parseTradeStatus(data, offset);
    offset += 1;

    const tokenProgram = parsePubkey(data, offset);
    offset += 32;
    const createdAt = parseU64(data, offset);
    offset += 8;
    const isBlocked = parseBool(data, offset);
    offset += 1;

    // Skip dareCid (65 bytes)
    const dareCid = data.subarray(offset, offset + 65);
    offset += 65;

    const tokenMint = parsePubkey(data, offset);
    offset += 32;
    const v0 = parseU64(data, offset);
    offset += 8;
    const v1 = parseU64(data, offset);
    offset += 8;
    const reserve0 = parseU64(data, offset);
    offset += 8;
    const reserve1 = parseU64(data, offset);
    offset += 8;

    // Parse submitters array (3 * Option<Pubkey>)
    const submitter0Result = parseOptionPubkey(data, offset);
    offset += submitter0Result.bytesRead;
    const submitter1Result = parseOptionPubkey(data, offset);
    offset += submitter1Result.bytesRead;
    const submitter2Result = parseOptionPubkey(data, offset);
    offset += submitter2Result.bytesRead;

    const tokenPlayerPayout = parseU64(data, offset);
    offset += 8;
    const tokenCreatorPayout = parseU64(data, offset);
    offset += 8;
    const migrationThreshold = parseU64(data, offset);
    offset += 8;
    const migrationFee = parseU64(data, offset);
    offset += 8;
    const openTimestamp = parseU64(data, offset);
    offset += 8;
    const successTime = parseU64(data, offset);
    offset += 8;

    // failTs: Option<u64>
    const failTs = parseOptionU64(data, offset);
    offset += failTs.bytesRead;

    // oldTradeStatus: Option<DareTradeStatus> (u8 variant when Some)
    const oldTradeStatus = parseOptionEnumByte(data, offset);
    offset += oldTradeStatus.bytesRead;

    const openDuration = parseU64(data, offset);
    offset += 8;
    const isStreamOnly = parseBool(data, offset);
    offset += 1;
    const isTokenless = parseBool(data, offset);
    offset += 1;

    // Convert timestamps to proper dates
    const createdAtDate =
      createdAt > 0 ? new Date(Number(createdAt) * 1000) : new Date();
    const openTimestampDate =
      openTimestamp > 0 ? new Date(Number(openTimestamp) * 1000) : new Date();

    // Use the actual tokenMint instead of placeholder
    const mint = tokenMint;

    console.log(
      `[BACKFILL] Parsing dare ${mint.slice(
        0,
        8
      )}... status=${dareStatus}, tradeStatus=${tradeStatus}, isTokenless=${isTokenless}, submitters=[${submitter0Result.value?.slice(0, 8) || "null"
      }, ${submitter1Result.value?.slice(0, 8) || "null"}, ${submitter2Result.value?.slice(0, 8) || "null"
      }]`
    );

    // Detect if this dare already exists to trigger IPFS fetch only on new creations
    const existing = await prisma.dare.findUnique({ where: { mint } });

    // Fetch attemptability and authorizedAttempters from IPFS if needed
    let attemptability: string | undefined;
    let authorizedAttempters: any;

    if (existing && existing.attemptability && existing.authorizedAttempters) {
      // Already have both fields, skip fetch
    } else {
      // Fetch from IPFS
      const cidString = Buffer.from(dareCid)
        .toString("utf8")
        .replace(/\0+$/, "");

      if (cidString) {
        try {
          const { metadata } = await getMetadataFromIpfs(cidString);
          const metadataProps = (metadata as any)?.properties;
          if (metadataProps) {
            attemptability = metadataProps.attemptability;
            authorizedAttempters = metadataProps.authorizedAttempters;
          }
        } catch (error) {
          console.warn(
            `[BACKFILL] Failed to fetch metadata for dare ${mint.slice(
              0,
              8
            )}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    }

    await prisma.dare.upsert({
      where: { mint },
      update: {
        creator,
        payoutLamports: payoutAmount,
        status: dareStatus as any, // Now parsed from blockchain
        tradeStatus: tradeStatus as any, // Now parsed from blockchain
        tokenProgram,
        submitter0: submitter0Result.value,
        submitter1: submitter1Result.value,
        submitter2: submitter2Result.value,
        v0,
        v1,
        reserve0,
        reserve1,
        isTokenless,
        ...(attemptability && { attemptability }),
        ...(authorizedAttempters !== undefined && { authorizedAttempters }),
      },
      create: {
        mint,
        creator,
        payoutLamports: payoutAmount,
        status: dareStatus as any,
        tradeStatus: tradeStatus as any,
        tokenProgram,
        createdAt: createdAtDate,
        isBlocked,
        cid: Buffer.from(dareCid).toString("utf8").replace(/\0+$/, ""),
        v0,
        v1,
        reserve0,
        reserve1,
        submitter0: submitter0Result.value,
        submitter1: submitter1Result.value,
        submitter2: submitter2Result.value,
        playerPayout: tokenPlayerPayout,
        creatorPayout: tokenCreatorPayout,
        migrationThreshold,
        migrationFee,
        openTimestamp: openTimestampDate,
        openDuration,
        isStreamOnly,
        isTokenless,
        attemptability: attemptability || "public",
        authorizedAttempters: authorizedAttempters || [],
      },
    });

    // If the dare is newly seen and unverified, fetch and log IPFS metadata
    if (dareStatus === "unverified") {
      const cidString = Buffer.from(dareCid)
        .toString("utf8")
        .replace(/\0+$/, "");
      // Fire-and-forget; avoid blocking the index loop
      void (async () => {
        try {
          const { metadata, url } = await getMetadataFromIpfs(cidString);
          // eslint-disable-next-line no-console
          console.log(
            `[BACKFILL][IPFS] Dare ${mint.slice(
              0,
              8
            )} CID=${cidString} URL=${url}`
          );
          // eslint-disable-next-line no-console
          console.log("[BACKFILL][IPFS] Metadata:", metadata);

          // LLM moderation step (async, best-effort)
          try {
            const mod = await moderateDareMetadata(metadata);
            // eslint-disable-next-line no-console
            console.log(
              `[BACKFILL][MODERATION] moderationAccepted=${mod.moderationAccepted
              } confidence=${mod.confidence.toFixed(
                3
              )} flagged=[${mod.flaggedCategories.join(", ")}]`
            );

            const moderatorPkStr = process.env.MODERATOR_PK || "";
            if (moderatorPkStr.length === 0) {
              console.warn(
                "[BACKFILL][MODERATION] MODERATOR_PK not set; skipping auto-moderation"
              );
            } else {
              try {
                const moderatorPk = new PublicKey(moderatorPkStr);
                const cfg: DareConfiguration = {
                  feeRecipient: new PublicKey(
                    process.env.FEE_RECIPIENT_ADDRESS!
                  ),
                  tokenProgram: new PublicKey(
                    process.env.TOKEN_PROGRAM_ADDRESS!
                  ),
                  darePayoutMin: BigInt(
                    process.env.DARE_PAYOUT_MIN || "1000000000"
                  ),
                  darePayoutMax: BigInt(
                    process.env.DARE_PAYOUT_MAX || "100000000000"
                  ),
                };

                // Auto-approve when accepted
                if (mod.moderationAccepted === true) {
                  const sendResp = await sendModerateApprove({
                    connection: connection as Connection,
                    config: cfg,
                    tokenMint: mint,
                    moderatorPublicKey: moderatorPk,
                  });
                  if (sendResp.success) {
                    console.log(
                      `[BACKFILL][MODERATION] Sent approve tx: ${sendResp.signature}`
                    );

                    // Create notification for dare creator
                    try {
                      const notificationService = new NotificationService();
                      await notificationService.createNotification({
                        wallet: creator,
                        type: "DARE_APPROVED",
                        dareMint: mint,
                        remarks: `Your dare ${mint} is now live.`,
                      });
                      console.log(
                        `[BACKFILL][NOTIFICATION] Created approval notification for creator ${creator.slice(
                          0,
                          8
                        )}`
                      );
                    } catch (notifError) {
                      console.warn(
                        `[BACKFILL][NOTIFICATION] Failed to create approval notification:`,
                        notifError
                      );
                    }
                  } else {
                    console.warn(
                      `[BACKFILL][MODERATION] Approve send failed: ${sendResp.error}`
                    );
                  }
                }
                // Mark as AI-rejected in database when not accepted
                else {
                  try {
                    // Update dare to set isAiRejected = true
                    await prisma.dare.update({
                      where: { mint },
                      data: { isAiRejected: true },
                    });

                    console.log(
                      `[BACKFILL][MODERATION] Marked dare as AI-rejected (flagged: ${mod.flaggedCategories.join(
                        ", "
                      )})`
                    );

                    // Create notification for dare creator
                    try {
                      const notificationService = new NotificationService();
                      const flaggedText =
                        mod.flaggedCategories.length > 0
                          ? ` Flagged for: ${mod.flaggedCategories.join(", ")}.`
                          : "";
                      await notificationService.createNotification({
                        wallet: creator,
                        type: "DARE_SUBMITTED",
                        dareMint: mint,
                        remarks: `Your dare is under review. You will be notified once the review is complete.`,
                      });
                      console.log(
                        `[BACKFILL][NOTIFICATION] Created review notification for creator ${creator.slice(
                          0,
                          8
                        )}`
                      );
                    } catch (notifError) {
                      console.warn(
                        `[BACKFILL][NOTIFICATION] Failed to create review notification:`,
                        notifError
                      );
                    }
                  } catch (dbError) {
                    console.warn(
                      `[BACKFILL][MODERATION] Failed to mark dare as AI-rejected:`,
                      dbError
                    );
                  }
                }
              } catch (se) {
                const serr = se instanceof Error ? se.message : String(se);
                console.warn(
                  `[BACKFILL][MODERATION] Invalid MODERATOR_PK or send error: ${serr}`
                );
              }
            }
          } catch (me) {
            const merr = me instanceof Error ? me : new Error(String(me));
            // eslint-disable-next-line no-console
            console.warn(
              `[BACKFILL][MODERATION] Failed to moderate CID=${cidString}: ${merr.message}`
            );
          }
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          // eslint-disable-next-line no-console
          console.warn(
            `[BACKFILL][IPFS] Failed to fetch metadata for ${mint.slice(
              0,
              8
            )}: ${err.message}`
          );
        }
      })();
    }

    // Double-Donkey evaluation
    void checkDonkey(mint, v0, v1, Math.floor(Date.now() / 1000), false);
  } catch (error) {
    console.error("[BACKFILL] Error parsing dare:", error);
  }
}

/**
 * BackfillService performs a one-time backfill of all existing program accounts
 * Includes full IPFS metadata fetching, AI moderation, and notifications
 */
export class BackfillService {
  private connection: Connection;

  constructor(rpcUrl?: string) {
    const RPC_URL =
      rpcUrl || process.env.SOLANA_RPC_URL || "http://localhost:8899";
    this.connection = new Connection(RPC_URL, "confirmed");
  }

  /**
   * Run the complete backfill process
   * Fetches all program accounts and processes them exactly like the indexer
   */
  async runBackfill(): Promise<void> {
    try {
      console.log("[BACKFILL] Starting backfill process...");
      console.log(`[BACKFILL] RPC URL: ${this.connection.rpcEndpoint}`);

      // Fetch all program accounts
      console.log("[BACKFILL] Fetching all program accounts...");
      const accounts = await this.connection.getProgramAccounts(PROGRAM_ID);
      console.log(`[BACKFILL] Found ${accounts.length} accounts to process`);

      let configCount = 0;
      let dareCount = 0;
      let unknownCount = 0;

      // Process each account
      for (const { pubkey, account } of accounts) {
        const accountType = getAccountType(account.data);

        if (accountType === "configuration") {
          console.log(
            `[BACKFILL] Processing config account: ${pubkey.toString()}`
          );
          await parseAndSaveConfig(account.data);
          configCount++;
        } else if (accountType === "dare") {
          console.log(
            `[BACKFILL] Processing dare account: ${pubkey.toString()}`
          );
          await parseAndSaveDare(account.data, this.connection);
          dareCount++;
        } else {
          console.warn(
            `[BACKFILL] Unknown account type for: ${pubkey.toString()}`
          );
          unknownCount++;
        }
      }

      console.log("[BACKFILL] ✅ Backfill process completed successfully!");
      console.log(`[BACKFILL] Summary:`);
      console.log(`  - Config accounts processed: ${configCount}`);
      console.log(`  - Dare accounts processed: ${dareCount}`);
      console.log(`  - Unknown accounts skipped: ${unknownCount}`);
      console.log(`  - Total accounts processed: ${accounts.length}`);
    } catch (error) {
      console.error("[BACKFILL] ❌ Backfill process failed:", error);
      throw error;
    }
  }
}
