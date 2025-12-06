import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Router } from "express";
import { ModeratorService } from "../services/moderator-service";
import { NextLevelVotingService } from "../services/next-level-voting-service";
import { DareConfiguration } from "../types/dare";
import {
  DEFAULT_SUBMISSION_DEADLINE_HOURS,
  DEFAULT_VOTING_TIMEOUT_MINS,
  DEFAULT_MIN_VOTES_TO_WIN,
} from "../types/next-level-dare";
import { ReviewSubmissionRequest } from "../types/dare-submission";
import { adminAuthMiddleware } from "../middleware/admin-auth";

// Shared connection picks up validator URL from env
const connection = new Connection(
  process.env.SOLANA_RPC_URL || "http://localhost:8899",
  "confirmed"
);

// Service wallet (only used to satisfy Anchor provider)
const serviceWallet = Keypair.generate();

// Helper to build config from env (mirror of dare-routes)
const makeConfig = (): DareConfiguration => ({
  feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
  tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
  darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
  darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
});

const router = Router();

// GET /api/moderator - check if a specific wallet address is a moderator
router.get("/:wallet/status", async (req, res) => {
  try {
    const wallet: string | undefined = req.params.wallet as string;

    if (!wallet) {
      return res
        .status(400)
        .json({ error: "moderatorPublicKey query parameter is required" });
    }

    let moderatorPk: PublicKey;
    try {
      moderatorPk = new PublicKey(wallet);
    } catch {
      return res
        .status(400)
        .json({ error: "Invalid moderator public key format" });
    }

    const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
    const resp = await svc.getModeratorStatus(moderatorPk);

    if (!resp.success) {
      return res.status(500).json({ error: resp.error });
    }

    if (!resp.isInitialized) {
      return res.status(404).json({
        message: "Moderator not initialized",
        isInitialized: false,
        moderatorAddress: resp.moderatorAddress,
        moderatorConfigPDA: resp.moderatorConfigPDA,
      });
    }

    res.json({
      message: "Moderator is initialized",
      isInitialized: true,
      isEnabled: resp.isEnabled,
      moderatorAddress: resp.moderatorAddress,
      moderatorConfigPDA: resp.moderatorConfigPDA,
    });
  } catch (err) {
    console.error("Error in GET /moderator:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/moderator/init – adds (or updates) a moderator
router.post("/init", async (req, res) => {
  try {
    const moderatorPkStr: string = req.body.moderatorPublicKey;
    if (!moderatorPkStr)
      return res.status(400).json({ error: "moderatorPublicKey required" });
    let moderatorPk: PublicKey;
    try {
      moderatorPk = new PublicKey(moderatorPkStr);
    } catch {
      return res.status(400).json({ error: "Invalid moderator key" });
    }

    const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
    const resp = await svc.initializeModerator(moderatorPk);
    if (!resp.success) return res.status(400).json({ error: resp.error });
    res.json(resp);
  } catch (err) {
    console.error("Error in /moderator/init:", err);
    res.status(500).json({ error: "internal" });
  }
});

// POST /api/moderator/moderate – approve / block a dare
router.post("/moderate", adminAuthMiddleware, async (req, res) => {
  try {
    const { tokenMint, isApproved = true, moderatorPublicKey } = req.body;
    if (!tokenMint)
      return res.status(400).json({ error: "tokenMint required" });
    let tokenMintPk: PublicKey;
    try {
      tokenMintPk = new PublicKey(tokenMint);
    } catch {
      return res.status(400).json({ error: "invalid tokenMint" });
    }
    const moderatorPk = moderatorPublicKey
      ? new PublicKey(moderatorPublicKey)
      : undefined;

    const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
    const resp = await svc.moderateDare(
      tokenMintPk.toString(),
      isApproved,
      moderatorPk
    );
    if (!resp.success) return res.status(400).json({ error: resp.error });
    res.json(resp);
  } catch (err) {
    console.error("Error in /moderator/moderate:", err);
    res.status(500).json({ error: "internal" });
  }
});

// POST /api/moderator/complete-dare – complete a dare as successful or failed
router.post("/complete-dare", adminAuthMiddleware, async (req, res) => {
  try {
    const { tokenMint, isSuccessful = true, moderatorPublicKey } = req.body;

    // Validate required tokenMint parameter
    if (!tokenMint) {
      return res.status(400).json({ error: "tokenMint required" });
    }

    // Validate tokenMint format
    let tokenMintPk: PublicKey;
    try {
      tokenMintPk = new PublicKey(tokenMint);
    } catch {
      return res.status(400).json({ error: "invalid tokenMint format" });
    }

    // Validate isSuccessful parameter
    if (typeof isSuccessful !== "boolean") {
      return res.status(400).json({ error: "isSuccessful must be a boolean" });
    }

    // Validate moderatorPublicKey if provided
    let moderatorPk: PublicKey | undefined;
    if (moderatorPublicKey) {
      try {
        moderatorPk = new PublicKey(moderatorPublicKey);
      } catch {
        return res
          .status(400)
          .json({ error: "invalid moderatorPublicKey format" });
      }
    }

    const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
    const resp = await svc.completeDare(
      tokenMintPk.toString(),
      isSuccessful,
      moderatorPk
    );

    if (!resp.success) {
      return res.status(400).json({ error: resp.error });
    }

    // If dare was successfully completed, trigger next-level voting session
    if (isSuccessful) {
      try {
        const nextLevelService = new NextLevelVotingService(
          connection,
          makeConfig(),
          serviceWallet
        );
        const votingSessionResp = await nextLevelService.createVotingSession({
          parentDareMint: tokenMintPk.toString(),
          submissionDeadlineHours: DEFAULT_SUBMISSION_DEADLINE_HOURS,
          votingTimeoutMins: DEFAULT_VOTING_TIMEOUT_MINS,
          minVotesToWin: DEFAULT_MIN_VOTES_TO_WIN,
        });

        // Log success/failure but don't fail the complete-dare response
        if (votingSessionResp.success) {
          console.log(
            `[NEXT-LEVEL] Created voting session for completed dare: ${tokenMintPk.toString()}`
          );
        } else {
          console.warn(
            `[NEXT-LEVEL] Failed to create voting session: ${votingSessionResp.error}`
          );
        }

        await nextLevelService.cleanup();
      } catch (error) {
        console.error(`[NEXT-LEVEL] Error creating voting session:`, error);
      }
    }

    res.json(resp);
  } catch (err) {
    console.error("Error in /moderator/complete-dare:", err);
    res.status(500).json({ error: "internal server error" });
  }
});

// POST /api/moderator/submissions/:submissionId/review - review a dare submission
router.post(
  "/submissions/:submissionId/review",
  adminAuthMiddleware,
  async (req, res) => {
    try {
      const { submissionId } = req.params;
      const { moderatorWallet, action, notes, isVoided } = req.body;

      // Validate required fields
      if (!moderatorWallet) {
        return res.status(400).json({
          success: false,
          error: "moderatorWallet is required",
        });
      }

      if (!action) {
        return res.status(400).json({
          success: false,
          error: "action is required (APPROVE, REJECT, or SELECT_WINNER)",
        });
      }

      if (!["APPROVE", "REJECT", "SELECT_WINNER"].includes(action)) {
        return res.status(400).json({
          success: false,
          error: "Invalid action. Must be APPROVE, REJECT, or SELECT_WINNER",
        });
      }

      // Validate isVoided can only be true with REJECT action
      if (isVoided === true && action !== "REJECT") {
        return res.status(400).json({
          success: false,
          error: "isVoided can only be true when action is REJECT",
        });
      }

      // Validate moderator wallet format
      try {
        new PublicKey(moderatorWallet);
      } catch {
        return res.status(400).json({
          success: false,
          error: "Invalid moderator wallet address",
        });
      }

      const moderatorService = new ModeratorService(
        connection,
        makeConfig(),
        serviceWallet
      );

      const request: ReviewSubmissionRequest = {
        submissionId,
        moderatorWallet,
        action: action as "APPROVE" | "REJECT" | "SELECT_WINNER",
        notes,
        isVoided: isVoided === true ? true : false, // Default to false if not provided
      };

      const response = await moderatorService.reviewSubmission(request);

      if (!response.success) {
        return res.status(400).json(response);
      }

      console.log("[MODERATOR] Submission reviewed:", {
        submissionId,
        action,
        isVoided: request.isVoided,
        status: response.submission?.status,
      });

      res.json(response);
    } catch (err) {
      console.error("Error in /moderator/submissions/review:", err);
      res.status(500).json({ error: "internal server error" });
    }
  }
);

// POST /api/moderator/fail-dare-by-time – fail an expired dare (works for both tokenized and tokenless)
router.post("/fail-dare-by-time", adminAuthMiddleware, async (req, res) => {
  try {
    const { tokenMint, dareStatePublicKey, moderatorPublicKey } = req.body;

    // Validate that exactly one identifier is provided
    if (
      (tokenMint && dareStatePublicKey) ||
      (!tokenMint && !dareStatePublicKey)
    ) {
      return res.status(400).json({
        error: "Must provide exactly one of: tokenMint or dareStatePublicKey",
      });
    }

    // Validate moderatorPublicKey is required
    if (!moderatorPublicKey) {
      return res.status(400).json({ error: "moderatorPublicKey required" });
    }

    // Validate moderatorPublicKey format
    let moderatorPk: PublicKey;
    try {
      moderatorPk = new PublicKey(moderatorPublicKey);
    } catch {
      return res
        .status(400)
        .json({ error: "invalid moderatorPublicKey format" });
    }

    // Validate tokenMint format if provided
    if (tokenMint) {
      try {
        new PublicKey(tokenMint);
      } catch {
        return res.status(400).json({ error: "invalid tokenMint format" });
      }
    }

    // Validate dareStatePublicKey format if provided
    if (dareStatePublicKey) {
      try {
        new PublicKey(dareStatePublicKey);
      } catch {
        return res
          .status(400)
          .json({ error: "invalid dareStatePublicKey format" });
      }
    }

    console.log("[MODERATOR] Fail dare by time request:", {
      tokenMint: tokenMint || "N/A",
      dareStatePublicKey: dareStatePublicKey || "N/A",
      moderatorPublicKey,
    });

    const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
    const resp = await svc.failDareByTime(
      tokenMint,
      dareStatePublicKey,
      moderatorPk
    );

    if (!resp.success) {
      return res.status(400).json({ error: resp.error });
    }

    console.log("[MODERATOR] Fail dare by time transaction built:", {
      dareStateAddress: resp.dareStateAddress,
      tokenMint: resp.tokenMint,
    });

    res.json(resp);
  } catch (err) {
    console.error("Error in /moderator/fail-dare-by-time:", err);
    res.status(500).json({ error: "internal server error" });
  }
});

// POST /api/moderator/complete-dare-tokenless – complete a tokenless dare as successful or failed
router.post(
  "/complete-dare-tokenless",
  adminAuthMiddleware,
  async (req, res) => {
    try {
      const {
        dareStatePublicKey,
        isSuccessful = true,
        moderatorPublicKey,
        player,
      } = req.body;

      // Validate required dareStatePublicKey parameter
      if (!dareStatePublicKey) {
        return res.status(400).json({ error: "dareStatePublicKey required" });
      }

      // Validate dareStatePublicKey format
      let dareStatePk: PublicKey;
      try {
        dareStatePk = new PublicKey(dareStatePublicKey);
      } catch {
        return res
          .status(400)
          .json({ error: "invalid dareStatePublicKey format" });
      }

      // Validate required player parameter
      if (!player) {
        return res
          .status(400)
          .json({ error: "player wallet address is required" });
      }

      // Validate player format
      let playerPk: PublicKey;
      try {
        playerPk = new PublicKey(player);
      } catch {
        return res
          .status(400)
          .json({ error: "invalid player wallet address format" });
      }

      // Validate isSuccessful parameter
      if (typeof isSuccessful !== "boolean") {
        return res
          .status(400)
          .json({ error: "isSuccessful must be a boolean" });
      }

      // Validate moderatorPublicKey if provided
      let moderatorPk: PublicKey | undefined;
      if (moderatorPublicKey) {
        try {
          moderatorPk = new PublicKey(moderatorPublicKey);
        } catch {
          return res
            .status(400)
            .json({ error: "invalid moderatorPublicKey format" });
        }
      }

      console.log("[MODERATOR-TOKENLESS] Complete dare request:", {
        dareStatePublicKey,
        isSuccessful,
        player,
        moderatorPublicKey: moderatorPublicKey || "service wallet",
      });

      const svc = new ModeratorService(connection, makeConfig(), serviceWallet);
      const resp = await svc.completeDareTokenless({
        dareStatePublicKey,
        isSuccessful,
        player,
        moderatorPublicKey,
      });

      if (!resp.success) {
        return res.status(400).json({ error: resp.error });
      }

      console.log("[MODERATOR-TOKENLESS] Dare completion transaction built:", {
        dareStateAddress: resp.dareStateAddress,
        playerPublicKey: resp.playerPublicKey,
        isSuccessful,
        player,
      });

      // If the dare was rejected (isSuccessful = false), mark the player's stream as rejected
      if (!isSuccessful) {
        try {
          const { LiveStreamService } = await import(
            "../services/live-stream-service"
          );
          const liveStreamService = new LiveStreamService();

          // Find and deactivate the active stream for this player
          const { prisma } = await import("../db/prisma-client");
          const activeStream = await prisma.liveStream.findFirst({
            where: {
              dareMint: dareStatePublicKey,
              playerWallet: player,
              active: true,
            },
          });

          if (activeStream) {
            await prisma.liveStream.update({
              where: { id: activeStream.id },
              data: {
                isRejected: true,
                active: false,
                rejectedAt: new Date(),
                rejectedBy:
                  moderatorPublicKey || serviceWallet.publicKey.toString(),
              },
            });

            console.log("[MODERATOR-TOKENLESS] Stream rejected:", {
              muxId: activeStream.muxId,
              dareMint: dareStatePublicKey,
              playerWallet: player,
            });

            // Close the Mux stream if it's still live
            if (activeStream.streamType !== "upload") {
              await liveStreamService.closeStream(activeStream.muxId);
            }
          } else {
            console.log(
              "[MODERATOR-TOKENLESS] No active stream found to reject for player:",
              player
            );
          }
        } catch (streamError) {
          // Log the error but don't fail the moderation request
          console.error(
            "[MODERATOR-TOKENLESS] Error rejecting stream:",
            streamError
          );
        }
      }

      res.json(resp);
    } catch (err) {
      console.error("Error in /moderator/complete-dare-tokenless:", err);
      res.status(500).json({ error: "internal server error" });
    }
  }
);

export default router;
