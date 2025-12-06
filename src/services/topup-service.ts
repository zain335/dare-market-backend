import { PublicKey } from "@solana/web3.js";
// @ts-ignore – fireblocks-sdk may lack bundled type declarations
import { RealFireblocksClient } from "./fireblocks-client";
import fs from "fs";
import path from "path";
import { prisma } from "../db/prisma-client";

// TODO: Move response types into shared definitions once database layer is added.
export interface TopUpAddressResponse {
  success: boolean;
  vaultAccountId?: string;
  address?: string;
  memo?: string;
  error?: string;
}

/**
 * TopUpService encapsulates all Fireblocks interactions for dare top-ups.
 *
 * – One Fireblocks vault account per dare (name: `dare-<mint>`)
 * – Provides SOL deposit address for UI
 * – Webhook handler & payout helpers stubbed (DB pending)
 */
export class TopUpService {
  private readonly fb;
  private readonly vaultCache: Map<string, string> = new Map(); // tokenMint -> vaultId (in-mem)

  constructor() {
    this.fb = RealFireblocksClient.fromEnv();
  }

  /**
   * Returns (or creates) a dedicated Fireblocks SOL deposit address for the given dare mint.
   * Currently uses in-memory cache; will persist once DB layer is available.
   */
  async getDepositAddress(tokenMint: string): Promise<TopUpAddressResponse> {
    try {
      // Validate mint format (throws if invalid)
      new PublicKey(tokenMint);

      //-------------------------------------------------------------
      // 1. Locate or create vault account
      //-------------------------------------------------------------
      // Try DB first
      let vaultRecord = await prisma.fireblocksVault.findUnique({
        where: { tokenMint },
      });

      let vaultId = vaultRecord?.vaultId ?? this.vaultCache.get(tokenMint);

      if (!vaultId) {
        const vaultName = `dare-${tokenMint}`;

        // Try to find an existing vault (name prefix search)
        const existing = await this.fb.getVaultAccountsWithPageInfo({
          namePrefix: vaultName,
        });
        if (existing?.accounts?.length) {
          vaultId = existing.accounts[0].id;
        } else {
          const created = await this.fb.createVaultAccount(vaultName);
          vaultId = created.id;
        }

        // Persist row
        await prisma.fireblocksVault.upsert({
          where: { tokenMint },
          update: { vaultId },
          create: { tokenMint, vaultId, depositAddr: "", memo: "" },
        });

        this.vaultCache.set(tokenMint, vaultId as string);
      }

      const assetIdToUse =
        process.env.FIREBLOCKS_ENV === "sandbox" ? "SOL_TEST" : "SOL";

      console.log({ assetIdToUse, vaultId });
      // Ensure asset exists in the vault
      try {
        await this.fb.getDepositAddresses(vaultId as string, assetIdToUse);
      } catch (assetErr: any) {
        if (assetErr?.response?.status === 400) {
          // Add SOL asset then continue
          await (this.fb as any).addAssetToVault(
            vaultId as string,
            assetIdToUse
          );
        } else {
          throw assetErr;
        }
      }

      //-------------------------------------------------------------
      // 2. Fetch or generate SOL deposit address
      //-------------------------------------------------------------
      const assetId = assetIdToUse;
      const vaultIdStr = vaultId as string; // non-null assertion for TS

      let addresses: any[] | undefined;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          addresses = await this.fb.getDepositAddresses(vaultIdStr, assetId);
          break; // success
        } catch (e: any) {
          const status = e?.response?.status;
          const body = e?.response?.data;
          // eslint-disable-next-line no-console
          console.warn(
            `getDepositAddresses attempt ${attempt + 1} failed:`,
            status,
            JSON.stringify(body)
          );
          if (status !== 400) throw e; // different error, rethrow
          // wallet not ready yet – wait 2s then retry
          await new Promise((res) => setTimeout(res, 2000));
        }
      }

      console.log({ vaultIdStr, assetId });

      if (!addresses || addresses.length === 0) {
        try {
          const newAddr = await this.fb.generateNewAddress(
            vaultIdStr,
            assetId,
            "dare-topup"
          );
          addresses = [newAddr];
        } catch (e: any) {
          // eslint-disable-next-line no-console
          console.error(
            "generateNewAddress failed:",
            e?.response?.status,
            JSON.stringify(e?.response?.data)
          );
          throw e;
        }
      }

      const { address, tag } = addresses[0]; // Fireblocks uses `tag` for SOL memo

      // Persist address if new or changed
      if (
        !vaultRecord ||
        vaultRecord.depositAddr !== address ||
        vaultRecord.memo !== tag
      ) {
        await prisma.fireblocksVault.upsert({
          where: { tokenMint },
          update: { depositAddr: address, memo: tag },
          create: {
            tokenMint,
            vaultId: vaultIdStr,
            depositAddr: address,
            memo: tag,
          },
        });
      }

      return {
        success: true,
        vaultAccountId: vaultIdStr,
        address,
        memo: tag,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  }

  /**
   * Placeholder for Fireblocks webhook processing.
   * TODO: Verify signature, persist contribution rows, trigger business logic.
   */
  async handleWebhook(body: any): Promise<void> {
    // TODO: verify webhook HMAC header.
    console.log("Received Fireblocks webhook:", JSON.stringify(body, null, 2));
  }

  // ------------------------ payout & refunds (stubs) ---------------------------

  /**
   * Sends accumulated SOL from dare vault to the winner.
   * TODO: implement once database & payout sizing logic are finalised.
   */
  async disburseToWinner(
    tokenMint: string,
    winnerPubkey: string,
    amountLamports: bigint
  ): Promise<void> {
    console.log(
      `(TODO) Disburse ${amountLamports} lamports from dare ${tokenMint} vault to winner ${winnerPubkey}`
    );
  }

  /**
   * Refunds all contributors from the dare vault.
   * TODO: implement once contributor tracking is persistent.
   */
  async refundAll(tokenMint: string): Promise<void> {
    console.log(`(TODO) Refund contributors for dare ${tokenMint}`);
  }
}
