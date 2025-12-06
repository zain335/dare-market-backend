import { Router, Request, Response } from "express";
import { Connection, clusterApiUrl, PublicKey, Keypair } from "@solana/web3.js";
import { AnchorProvider, Program, Wallet } from "@coral-xyz/anchor";
import {
  formatDareStatusFromAnchor,
  formatTradeStatusFromAnchor,
  formatSubmittersArray,
} from "../utils/dare-utils";
import { prisma } from "../db/prisma-client";

// Load IDL dynamically
// eslint-disable-next-line @typescript-eslint/no-var-requires
const idl = require("../idl/dare_tokens.json");

const router = Router();

const connection = new Connection(
  process.env.SOLANA_RPC_URL || "http://localhost:8899",
  "confirmed"
);
const provider = new AnchorProvider(
  connection,
  new Wallet(Keypair.generate()),
  AnchorProvider.defaultOptions()
);
const program = new Program(idl, provider);

/**
 * Helper function to determine if a dare is expired
 * @param openTimestamp - Unix timestamp in seconds when dare was opened
 * @param openDuration - Duration in seconds for how long dare accepts players
 * @returns true if dare is expired, false otherwise
 */
const isDareExpired = (
  openTimestamp: number,
  openDuration: number
): boolean => {
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const expirationTime = openTimestamp + openDuration;
  return currentTimestamp > expirationTime;
};

router.get("/list", async (req: Request, res: Response) => {
  try {
    let statusFilter = (req.query.status as string | undefined)?.toLowerCase();
    const creatorFilter = req.query.creator as string | undefined;
    const submitterFilter = req.query.submitter as string | undefined;
    const submissionStatusFilter = req.query.submissionStatus as
      | string
      | undefined;
    const includeDisabled = req.query.includeDisabled === "true";
    const includeExpired = req.query.includeExpired === "true";
    const limit = req.query.limit
      ? Math.max(1, Math.min(1000, Number(req.query.limit)))
      : 100;
    const cursor = req.query.cursor as string | undefined; // tokenMint string

    // Validate submissionStatus parameter
    const validSubmissionStatuses = [
      "all",
      "PENDING",
      "APPROVED",
      "REJECTED",
      "WINNER",
    ];
    if (
      submissionStatusFilter &&
      !validSubmissionStatuses.includes(submissionStatusFilter)
    ) {
      return res.status(400).json({
        success: false,
        error: `Invalid submissionStatus. Must be one of: ${validSubmissionStatuses.join(
          ", "
        )}`,
      });
    }

    // If submissionStatus is provided, force status to 'accepted'
    // submissionStatus only works with accepted dares
    if (submissionStatusFilter) {
      if (statusFilter && statusFilter !== "accepted") {
        // Ignore submissionStatus if status is not accepted
        console.log(
          "[DARE-LIST] Ignoring submissionStatus because status is not accepted"
        );
      } else {
        statusFilter = "accepted";
      }
    }

    // Fetch all dare accounts for this program
    const accounts = await (program.account as any).dare.all();

    let items = accounts.map((acc: any) => {
      const d = acc.account as any;
      const openTimestamp = Number(d.openTimestamp);
      const openDuration = Number(d.openDuration);
      return {
        tokenMint: d.tokenMint.toString(),
        creator: d.creator.toString(),
        dareStatus: formatDareStatusFromAnchor(d.dareStatus),
        tradeStatus: formatTradeStatusFromAnchor(d.tradeStatus),
        payout: d.payoutAmount.toString(),
        openTimestamp,
        openDuration,
        isBlocked: d.isBlocked as boolean,
        isTokenless: (d.isTokenless as boolean) ?? false,
        submitters: formatSubmittersArray(d.submitters),
        ipfsCid: d.dareCid
          ? Buffer.from(d.dareCid).toString().replace(/\0+$/, "")
          : "",
        isExpired: isDareExpired(openTimestamp, openDuration),
      };
    });

    // Filter out unverified, blocked, or banned dares (always)
    items = items.filter((i: any) => {
      const allowedStatuses = ["open", "accepted", "completed", "unverified"];
      const isAllowedStatus = allowedStatuses.includes(i.dareStatus);
      const isBanned = i.tradeStatus === "banned";
      return isAllowedStatus && !i.isBlocked && !isBanned;
    });

    // Optional filters --------------------------------------------------
    if (statusFilter)
      items = items.filter((i: any) => i.dareStatus === statusFilter);
    if (creatorFilter)
      items = items.filter((i: any) => i.creator === creatorFilter);

    // Submitter filter: check if wallet is in submitters array
    // We'll also check dare submissions later if needed
    if (submitterFilter) {
      // First filter: check if submitter is in the dare's submitters array
      const daresWithSubmitterInArray = new Set(
        items
          .filter((i: any) =>
            i.submitters &&
            i.submitters.some((s: any) =>
              s && s.toLowerCase() === submitterFilter.toLowerCase()
            )
          )
          .map((i: any) => i.tokenMint)
      );

      // We'll check submissions later and combine the results
      // For now, just mark which dares have the submitter in their array
      items.forEach((i: any) => {
        i._hasSubmitterInArray = daresWithSubmitterInArray.has(i.tokenMint);
      });
    }

    // Filter out expired dares for 'open' status only unless includeExpired=true
    if (!includeExpired) {
      items = items.filter((i: any) => {
        // Only filter expiration for 'open' status dares (actively accepting players)
        if (i.dareStatus === "open" && i.isExpired) {
          return false;
        }
        // Keep all other statuses (accepted, completed, unverified) regardless of expiration
        return true;
      });
    }

    // Fetch streams and submissions for all dares
    const dareMints = items.map((i: any) => i.tokenMint);

    // Fetch all active, non-rejected streams for these dares
    const streams = await prisma.liveStream.findMany({
      where: {
        dareMint: { in: dareMints },
        active: true,
        isRejected: false
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    // Group streams by dareMint
    const streamsByDare = new Map<string, any[]>();
    streams.forEach((stream: any) => {
      if (!streamsByDare.has(stream.dareMint!)) {
        streamsByDare.set(stream.dareMint!, []);
      }
      streamsByDare.get(stream.dareMint!)!.push({
        muxId: stream.muxId,
        playbackId: stream.playbackId,
        playerWallet: stream.playerWallet,
        streamKey: stream.streamKey,
        isActive: stream.status === "active", // Use real-time status instead of permanent active flag
        status: stream.status, // Include the raw status for frontend
        mux: {
          id: stream.muxId,
          playbackId: stream.playbackId,
        },
        livepeer: {
          streamKey: stream.streamKey,
        },
        // Include recording/asset data if available (only when ready)
        recording:
          stream.assetId && stream.assetPlaybackId
            ? {
              assetId: stream.assetId,
              playbackId: stream.assetPlaybackId,
              playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
              duration: stream.assetDuration,
              recordedAt: stream.assetCreatedAt,
            }
            : null,
      });
    });

    // Fetch submissions if needed for submissionStatus or submitter filtering
    const needsSubmissions =
      (submissionStatusFilter && statusFilter === "accepted") ||
      submitterFilter;

    let submissions: any[] = [];
    if (needsSubmissions) {
      const submissionWhere: any = {
        dareMint: { in: dareMints },
      };

      // Don't filter by wallet here - we need all submissions for proper response
      // We'll filter later if needed for submitter filtering

      submissions = await prisma.dareSubmission.findMany({
        where: submissionWhere,
        orderBy: {
          submittedAt: "desc",
        },
      });
    }

    // Submission filtering (only if submissionStatus is provided and status is accepted)
    if (submissionStatusFilter && statusFilter === "accepted") {

      // Create stream lookup map by playerWallet for each dare
      const streamsByDareAndWallet = new Map<string, Map<string, any>>();
      streams.forEach((stream: any) => {
        if (!streamsByDareAndWallet.has(stream.dareMint!)) {
          streamsByDareAndWallet.set(stream.dareMint!, new Map());
        }
        if (stream.playerWallet !== null) {
          streamsByDareAndWallet
            .get(stream.dareMint!)!
            .set(stream.playerWallet, stream);
        }
      });

      // Group submissions by dareMint and attach stream data
      const submissionsByDare = new Map<string, any[]>();
      submissions.forEach((sub: any) => {
        if (!submissionsByDare.has(sub.dareMint)) {
          submissionsByDare.set(sub.dareMint, []);
        }

        // Get stream for this submission's wallet
        const streamMap = streamsByDareAndWallet.get(sub.dareMint);
        const stream = streamMap?.get(sub.submitterWallet);

        // Build recording data if available
        const recording =
          stream?.assetId && stream?.assetPlaybackId
            ? {
              assetId: stream.assetId,
              playbackId: stream.assetPlaybackId,
              playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
              duration: stream.assetDuration,
              recordedAt: stream.assetCreatedAt,
            }
            : null;

        // Build stream info
        const streamInfo = stream
          ? {
            muxId: stream.muxId,
            playbackId: stream.playbackId,
            isActive: stream.status === "active", // Use real-time status instead of permanent active flag
            status: stream.status, // Include the raw status for frontend
            recording,
          }
          : null;

        submissionsByDare.get(sub.dareMint)!.push({
          id: sub.id,
          submitterWallet: sub.submitterWallet,
          submitterSlot: sub.submitterSlot,
          proofUrl: sub.proofUrl,
          proofIpfsCid: sub.proofIpfsCid,
          description: sub.description,
          status: sub.status,
          moderatorNotes: sub.moderatorNotes,
          reviewedBy: sub.reviewedBy,
          reviewedAt: sub.reviewedAt,
          nextLevelConsent: sub.nextLevelConsent,
          submittedAt: sub.submittedAt,
          updatedAt: sub.updatedAt,
          stream: streamInfo, // Include stream with recording
        });
      });

      // Filter dares and attach submissions and streams
      items = items.filter((dare: any) => {
        const dareSubmissions = submissionsByDare.get(dare.tokenMint) || [];

        // Filter out dares with no submissions
        if (dareSubmissions.length === 0) {
          return false;
        }

        // Filter submissions based on submissionStatus
        let filteredSubmissions = dareSubmissions;
        if (submissionStatusFilter !== "all") {
          filteredSubmissions = dareSubmissions.filter(
            (sub: any) => sub.status === submissionStatusFilter
          );
        }

        // Only include dare if it has matching submissions
        if (filteredSubmissions.length === 0) {
          return false;
        }

        // Attach filtered submissions and streams to dare
        dare.submissions = filteredSubmissions;
        dare.streams = streamsByDare.get(dare.tokenMint) || [];
        dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);
        return true;
      });

      console.log(
        `[DARE-LIST] Filtered to ${items.length} dares with submissionStatus=${submissionStatusFilter}`
      );
    } else {
      // Attach streams to all dares even without submission filtering
      items.forEach((dare: any) => {
        dare.streams = streamsByDare.get(dare.tokenMint) || [];
        dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);
      });
    }

    // Apply submitter filter (if provided and not already handled by submissionStatus filter)
    if (submitterFilter && (!submissionStatusFilter || statusFilter !== "accepted")) {
      // Build a set of dare mints that have submissions from this wallet
      const daresWithSubmitterInSubmissions = new Set(
        submissions
          .filter((sub: any) =>
            sub.submitterWallet &&
            sub.submitterWallet.toLowerCase() === submitterFilter.toLowerCase()
          )
          .map((sub: any) => sub.dareMint)
      );

      // Filter dares: keep if submitter is in array OR has a submission
      items = items.filter((dare: any) => {
        const hasSubmitterInArray = dare._hasSubmitterInArray || false;
        const hasSubmitterInSubmissions = daresWithSubmitterInSubmissions.has(dare.tokenMint);

        // Clean up temporary flag
        delete dare._hasSubmitterInArray;

        return hasSubmitterInArray || hasSubmitterInSubmissions;
      });

      console.log(
        `[DARE-LIST] Filtered to ${items.length} dares with submitter=${submitterFilter}`
      );

      // Now attach submissions to the filtered dares
      // Create stream lookup map by playerWallet for each dare
      const streamsByDareAndWallet = new Map<string, Map<string, any>>();
      streams.forEach((stream: any) => {
        if (!streamsByDareAndWallet.has(stream.dareMint!)) {
          streamsByDareAndWallet.set(stream.dareMint!, new Map());
        }
        if (stream.playerWallet !== null) {
          streamsByDareAndWallet
            .get(stream.dareMint!)!
            .set(stream.playerWallet, stream);
        }
      });

      // Group submissions by dareMint
      const submissionsByDare = new Map<string, any[]>();
      submissions.forEach((sub: any) => {
        if (!submissionsByDare.has(sub.dareMint)) {
          submissionsByDare.set(sub.dareMint, []);
        }

        // Get stream for this submission's wallet
        const streamMap = streamsByDareAndWallet.get(sub.dareMint);
        const stream = streamMap?.get(sub.submitterWallet);

        // Build recording data if available
        const recording =
          stream?.assetId && stream?.assetPlaybackId
            ? {
              assetId: stream.assetId,
              playbackId: stream.assetPlaybackId,
              playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
              duration: stream.assetDuration,
              recordedAt: stream.assetCreatedAt,
            }
            : null;

        // Build stream info
        const streamInfo = stream
          ? {
            muxId: stream.muxId,
            playbackId: stream.playbackId,
            isActive: stream.status === "active",
            status: stream.status,
            recording,
          }
          : null;

        submissionsByDare.get(sub.dareMint)!.push({
          id: sub.id,
          submitterWallet: sub.submitterWallet,
          submitterSlot: sub.submitterSlot,
          proofUrl: sub.proofUrl,
          proofIpfsCid: sub.proofIpfsCid,
          description: sub.description,
          status: sub.status,
          moderatorNotes: sub.moderatorNotes,
          reviewedBy: sub.reviewedBy,
          reviewedAt: sub.reviewedAt,
          nextLevelConsent: sub.nextLevelConsent,
          submittedAt: sub.submittedAt,
          updatedAt: sub.updatedAt,
          stream: streamInfo,
        });
      });

      // Attach submissions to dares
      items.forEach((dare: any) => {
        dare.submissions = submissionsByDare.get(dare.tokenMint) || [];
      });
    } else {
      // Clean up temporary flags
      items.forEach((dare: any) => {
        delete dare._hasSubmitterInArray;
      });
    }

    // Fetch isFeatured and isDisabled status from database for all dares
    const dareRecords = await prisma.dare.findMany({
      where: {
        mint: { in: dareMints },
      },
      select: {
        mint: true,
        isFeatured: true,
        isDisabled: true,
      },
    });

    // Create lookup maps
    const isFeaturedMap = new Map<string, boolean>();
    const isDisabledMap = new Map<string, boolean>();
    dareRecords.forEach((record) => {
      isFeaturedMap.set(record.mint, record.isFeatured);
      isDisabledMap.set(record.mint, record.isDisabled);
    });

    // Attach isFeatured and isDisabled to all dares
    items.forEach((dare: any) => {
      dare.isFeatured = isFeaturedMap.get(dare.tokenMint) || false;
      dare.isDisabled = isDisabledMap.get(dare.tokenMint) || false;
    });

    // Filter out disabled dares by default (unless includeDisabled=true)
    if (!includeDisabled) {
      items = items.filter((dare: any) => !dare.isDisabled);
    }

    // Deterministic ordering by tokenMint string
    items.sort((a: any, b: any) => a.tokenMint.localeCompare(b.tokenMint));

    // Pagination via cursor --------------------------------------------
    if (cursor) {
      const idx = items.findIndex((i: any) => i.tokenMint === cursor);
      if (idx >= 0) items = items.slice(idx + 1);
    }

    // Apply limit
    items = items.slice(0, limit);

    res.json({ success: true, data: items });
  } catch (err) {
    console.error("Error in /api/dares/list:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /featured
 * Returns dares marked as featured (isFeatured=true) sorted by payout amount
 * Query params:
 *   - limit: number of dares to return (default: 5, max: 100)
 *   - includeDisabled: if 'true', include disabled dares (default: false)
 */
router.get("/featured", async (req: Request, res: Response) => {
  try {
    const includeDisabled = req.query.includeDisabled === "true";
    const limit = req.query.limit
      ? Math.max(1, Math.min(100, Number(req.query.limit)))
      : 5;

    // Fetch featured dare mints from database
    const featuredDares = await prisma.dare.findMany({
      where: {
        isFeatured: true,
      },
      select: {
        mint: true,
      },
    });

    const featuredMints = new Set(featuredDares.map((d) => d.mint));

    if (featuredMints.size === 0) {
      return res.json({ success: true, data: [] });
    }

    // Fetch all dare accounts from Solana program
    const accounts = await (program.account as any).dare.all();

    // Only process dares that are marked as featured in database
    let items = accounts
      .filter((acc: any) => {
        const tokenMint = acc.account.tokenMint.toString();
        return featuredMints.has(tokenMint);
      })
      .map((acc: any) => {
        const d = acc.account as any;
        const openTimestamp = Number(d.openTimestamp);
        const openDuration = Number(d.openDuration);
        return {
          tokenMint: d.tokenMint.toString(),
          creator: d.creator.toString(),
          dareStatus: formatDareStatusFromAnchor(d.dareStatus),
          tradeStatus: formatTradeStatusFromAnchor(d.tradeStatus),
          payout: d.payoutAmount.toString(),
          payoutBigInt: BigInt(d.payoutAmount.toString()), // For sorting
          openTimestamp,
          openDuration,
          isBlocked: d.isBlocked as boolean,
          isTokenless: (d.isTokenless as boolean) ?? false,
          submitters: formatSubmittersArray(d.submitters),
          ipfsCid: d.dareCid
            ? Buffer.from(d.dareCid).toString().replace(/\0+$/, "")
            : "",
          isExpired: isDareExpired(openTimestamp, openDuration),
        };
      });

    // Filter out blocked and banned dares
    items = items.filter((i: any) => {
      return !i.isBlocked && i.tradeStatus !== "banned";
    });

    if (items.length === 0) {
      return res.json({ success: true, data: [] });
    }

    // Fetch submissions and streams for these dares
    const dareMints = items.map((i: any) => i.tokenMint);

    const [submissions, streams] = await Promise.all([
      prisma.dareSubmission.findMany({
        where: {
          dareMint: { in: dareMints },
        },
        orderBy: {
          submittedAt: "desc",
        },
      }),
      prisma.liveStream.findMany({
        where: {
          dareMint: { in: dareMints },
          active: true,
          isRejected: false
        },
        orderBy: {
          createdAt: "asc",
        },
      }),
    ]);

    // Group submissions and streams by dareMint
    const submissionsByDare = new Map<string, any[]>();
    const streamsByDare = new Map<string, any[]>();

    submissions.forEach((sub: any) => {
      if (!submissionsByDare.has(sub.dareMint)) {
        submissionsByDare.set(sub.dareMint, []);
      }
      submissionsByDare.get(sub.dareMint)!.push(sub);
    });

    streams.forEach((stream: any) => {
      if (!streamsByDare.has(stream.dareMint!)) {
        streamsByDare.set(stream.dareMint!, []);
      }
      streamsByDare.get(stream.dareMint!)!.push(stream);
    });

    // Sort by payout amount (descending - highest first)
    items.sort((a: any, b: any) => {
      if (a.payoutBigInt > b.payoutBigInt) return -1;
      if (a.payoutBigInt < b.payoutBigInt) return 1;
      return 0;
    });

    // Take top N
    items = items.slice(0, limit);

    // Fetch creator usernames for the final filtered dares (single query)
    const creatorWallets: string[] = Array.from(
      new Set(items.map((i: any) => i.creator as string))
    );
    const creatorProfiles = await prisma.profile.findMany({
      where: {
        wallet: { in: creatorWallets },
      },
      select: {
        wallet: true,
        username: true,
      },
    });

    // Create lookup map for O(1) access
    const creatorUsernameMap = new Map<string, string | null>();
    creatorProfiles.forEach((profile) => {
      creatorUsernameMap.set(profile.wallet, profile.username);
    });

    // Build full response with submissions and streams
    // Create stream lookup map by playerSlot for each dare
    const streamsByDareAndSlot = new Map<string, Map<number, any>>();
    streams.forEach((stream: any) => {
      if (!streamsByDareAndSlot.has(stream.dareMint!)) {
        streamsByDareAndSlot.set(stream.dareMint!, new Map());
      }
      if (stream.playerSlot !== null) {
        streamsByDareAndSlot
          .get(stream.dareMint!)!
          .set(stream.playerSlot, stream);
      }
    });

    // Attach submissions and streams to each dare
    items.forEach((dare: any) => {
      const dareSubs = submissionsByDare.get(dare.tokenMint) || [];
      const dareStreams = streamsByDare.get(dare.tokenMint) || [];

      // Format submissions with stream data
      dare.submissions = dareSubs.map((sub: any) => {
        const streamMap = streamsByDareAndSlot.get(sub.dareMint);
        const stream = streamMap?.get(sub.submitterSlot);

        // Build recording data if available
        const recording =
          stream?.assetId && stream?.assetPlaybackId
            ? {
              assetId: stream.assetId,
              playbackId: stream.assetPlaybackId,
              playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
              duration: stream.assetDuration,
              recordedAt: stream.assetCreatedAt,
            }
            : null;

        // Build stream info
        const streamInfo = stream
          ? {
            muxId: stream.muxId,
            playbackId: stream.playbackId,
            isActive: stream.status === "active",
            status: stream.status,
            recording,
          }
          : null;

        return {
          id: sub.id,
          submitterWallet: sub.submitterWallet,
          submitterSlot: sub.submitterSlot,
          proofUrl: sub.proofUrl,
          proofIpfsCid: sub.proofIpfsCid,
          description: sub.description,
          status: sub.status,
          moderatorNotes: sub.moderatorNotes,
          reviewedBy: sub.reviewedBy,
          reviewedAt: sub.reviewedAt,
          nextLevelConsent: sub.nextLevelConsent,
          submittedAt: sub.submittedAt,
          updatedAt: sub.updatedAt,
          stream: streamInfo,
        };
      });

      // Format streams
      dare.streams = dareStreams.map((stream: any) => ({
        muxId: stream.muxId,
        playbackId: stream.playbackId,
        playerWallet: stream.playerWallet,
        streamKey: stream.streamKey,
        isActive: stream.status === "active",
        status: stream.status,
        mux: {
          id: stream.muxId,
          playbackId: stream.playbackId,
        },
        livepeer: {
          streamKey: stream.streamKey,
        },
        recording:
          stream.assetId && stream.assetPlaybackId
            ? {
              assetId: stream.assetId,
              playbackId: stream.assetPlaybackId,
              playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
              duration: stream.assetDuration,
              recordedAt: stream.assetCreatedAt,
            }
            : null,
      }));

      dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);

      // Attach creator username
      dare.creatorUsername = creatorUsernameMap.get(dare.creator) || null;

      // Remove payoutBigInt helper field
      delete dare.payoutBigInt;
    });

    // Fetch isFeatured and isDisabled status from database for all dares
    const featuredDareMints = items.map((i: any) => i.tokenMint);
    const featuredDareRecords = await prisma.dare.findMany({
      where: {
        mint: { in: featuredDareMints },
      },
      select: {
        mint: true,
        isFeatured: true,
        isDisabled: true,
      },
    });

    // Create lookup maps
    const featuredMap = new Map<string, boolean>();
    const disabledMap = new Map<string, boolean>();
    featuredDareRecords.forEach((record) => {
      featuredMap.set(record.mint, record.isFeatured);
      disabledMap.set(record.mint, record.isDisabled);
    });

    // Attach isFeatured and isDisabled to all dares
    items.forEach((dare: any) => {
      dare.isFeatured = featuredMap.get(dare.tokenMint) || false;
      dare.isDisabled = disabledMap.get(dare.tokenMint) || false;
    });

    // Filter out disabled dares by default (unless includeDisabled=true)
    if (!includeDisabled) {
      items = items.filter((dare: any) => !dare.isDisabled);
    }

    res.json({ success: true, data: items });
  } catch (err) {
    console.error("Error in /api/dares/featured:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

export default router;
