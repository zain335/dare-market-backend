import { Connection } from "@solana/web3.js";
import { Router } from "express";
import { prisma } from "../db/prisma-client";
import { DonationService } from "../services/donation-service";

const router = Router();

// Use env or fall back to localhost validator
const RPC_URL = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const connection = new Connection(RPC_URL, "confirmed");
const donationService = new DonationService(connection);

router.post("/", async (req, res) => {
  const { donorPublicKey, recipientPublicKey, amountSol, dareMint } = req.body;
  const resp = await donationService.buildDonationTransaction({
    donorPublicKey,
    recipientPublicKey,
    amountSol: Number(amountSol),
    dareMint,
  });
  res.json(resp);
});

// Client calls this after submitting the signed tx
router.post("/confirm", async (req, res) => {
  try {
    const { donationId, txSignature } = req.body;
    if (!donationId || !txSignature)
      return res
        .status(400)
        .json({ error: "donationId and txSignature required" });

    const donation = await (prisma as any).donation.findUnique({
      where: { id: donationId },
    });
    if (!donation) return res.status(404).json({ error: "donation not found" });
    if (donation.status !== "PENDING")
      return res.status(400).json({ error: "already confirmed" });

    // Verify memo matches (best-effort)
    const tx = await connection.getParsedTransaction(txSignature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (!tx) return res.status(400).json({ error: "tx not confirmed yet" });

    // Check if strict memo verification is enabled (default: false for dev/testing)
    const strictMemoVerification =
      process.env.STRICT_MEMO_VERIFICATION === "true";

    // Check for memo instruction and verify donationId
    const memos = (tx.transaction.message as any).instructions.filter(
      (ix: any) =>
        ix.program === "spl-memo" ||
        ix.programId?.toString() ===
          "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"
    );

    console.log("[DONATION] Found memo instructions:", memos.length);
    console.log("[DONATION] Expected donationId:", donationId);
    console.log("[DONATION] Strict verification:", strictMemoVerification);

    let memoOk = false;

    if (memos.length === 0) {
      console.warn(
        "[DONATION] ⚠️  WARNING: No memo instruction found in transaction!"
      );
      console.warn(
        "[DONATION] ⚠️  This transaction may not have been built by the backend."
      );
      if (strictMemoVerification) {
        console.error(
          "[DONATION] ❌ Strict mode: Rejecting transaction without memo"
        );
        return res.status(400).json({
          error:
            "memo missing - transaction must include memo instruction with donationId",
        });
      } else {
        console.warn(
          "[DONATION] ⚠️  Lenient mode: Allowing transaction without memo verification"
        );
        console.warn(
          "[DONATION] ⚠️  Set STRICT_MEMO_VERIFICATION=true in production!"
        );
        memoOk = true; // Allow in lenient mode
      }
    } else {
      // Verify memo content
      memoOk = memos.some((ix: any) => {
        console.log(
          "[DONATION] Checking memo instruction:",
          JSON.stringify(ix, null, 2)
        );

        // Check parsed field (if available)
        if (ix.parsed === donationId) {
          console.log("[DONATION] ✓ Matched via parsed field");
          return true;
        }

        // Check data field - it might be base64 encoded
        if (ix.data) {
          try {
            // Try to decode as base64
            const decoded = Buffer.from(ix.data, "base64").toString("utf8");
            console.log("[DONATION] Decoded memo (base64):", decoded);
            if (decoded === donationId) {
              console.log("[DONATION] ✓ Matched via base64 decoded data");
              return true;
            }
          } catch (e) {
            console.log(
              "[DONATION] Base64 decode failed, trying direct comparison"
            );
            // If base64 fails, try direct comparison
            if (ix.data === donationId) {
              console.log("[DONATION] ✓ Matched via direct data comparison");
              return true;
            }
          }
        }

        return false;
      });

      if (!memoOk) {
        console.error(
          "[DONATION] ❌ Memo verification failed: donationId mismatch"
        );
        console.error("[DONATION] Expected:", donationId);
        console.error(
          "[DONATION] Found memos:",
          JSON.stringify(memos, null, 2)
        );

        if (strictMemoVerification) {
          return res
            .status(400)
            .json({ error: "memo mismatch - donationId does not match" });
        } else {
          console.warn(
            "[DONATION] ⚠️  Lenient mode: Allowing despite memo mismatch"
          );
          memoOk = true; // Allow in lenient mode
        }
      } else {
        console.log("[DONATION] ✓ Memo verified successfully");
      }
    }

    await (prisma as any).donation.update({
      where: { id: donationId },
      data: { status: "CONFIRMED", txSignature, confirmedAt: new Date() },
    });

    res.json({ success: true });
  } catch (err) {
    console.error("donation confirm error", err);
    res.status(500).json({ error: "internal" });
  }
});

// Get top donator for a specific dare
router.get("/top/:dareMint", async (req, res) => {
  try {
    const { dareMint } = req.params;

    // Validate dareMint parameter
    if (!dareMint) {
      return res.status(400).json({ error: "dareMint parameter is required" });
    }

    // Fetch all confirmed donations for this dare
    const donations = await prisma.donation.findMany({
      where: {
        dareMint,
        status: "CONFIRMED",
      },
      orderBy: {
        confirmedAt: "desc",
      },
    });

    // If no donations found
    if (donations.length === 0) {
      return res.json({
        success: true,
        topDonator: null,
      });
    }

    // Group by donor and calculate totals
    const donorTotals = new Map<
      string,
      { totalLamports: bigint; count: number; donations: any[] }
    >();

    donations.forEach((donation) => {
      const donor = donation.donor;
      if (!donorTotals.has(donor)) {
        donorTotals.set(donor, {
          totalLamports: BigInt(0),
          count: 0,
          donations: [],
        });
      }

      const donorData = donorTotals.get(donor)!;
      donorData.totalLamports += BigInt(donation.lamports.toString());
      donorData.count += 1;
      donorData.donations.push({
        id: donation.id,
        lamports: donation.lamports.toString(),
        txSignature: donation.txSignature,
        confirmedAt: donation.confirmedAt,
      });
    });

    // Find the top donator (highest total lamports)
    let topDonor: string | null = null;
    let maxLamports = BigInt(0);

    for (const [donor, data] of donorTotals.entries()) {
      if (data.totalLamports > maxLamports) {
        maxLamports = data.totalLamports;
        topDonor = donor;
      }
    }

    if (!topDonor) {
      return res.json({
        success: true,
        topDonator: null,
      });
    }

    const topDonatorData = donorTotals.get(topDonor)!;

    // Fetch profile data for top donor
    const profile = await prisma.profile.findUnique({
      where: { wallet: topDonor },
      select: {
        username: true,
        displayName: true,
        avatarCid: true,
      },
    });

    res.json({
      success: true,
      topDonator: {
        donor: topDonor,
        totalLamports: topDonatorData.totalLamports.toString(),
        donationCount: topDonatorData.count,
        donations: topDonatorData.donations,
        profile: profile
          ? {
              username: profile.username,
              displayName: profile.displayName,
              avatarCid: profile.avatarCid,
            }
          : null,
      },
    });
  } catch (err) {
    console.error("top donator error", err);
    res.status(500).json({ error: "internal server error" });
  }
});

export default router;
