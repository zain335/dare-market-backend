import { AnchorProvider, Program, Wallet } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { Request, Response, Router } from "express";
import { prisma } from "../db/prisma-client";
import { adminAuthMiddleware } from "../middleware/admin-auth";
import { DareAcceptService } from "../services/dare-accept-service";
import { analyticsService } from "../services/analytics-service";
import {
  formatDareStatusFromAnchor,
  formatSubmittersArray,
  formatTradeStatusFromAnchor,
} from "../utils/dare-utils";

// Load IDL dynamically
// eslint-disable-next-line @typescript-eslint/no-var-requires
const idl = require("../idl/dare_tokens.json");

const router = Router();

// Apply JWT authentication to all admin routes
// router.use(adminAuthMiddleware);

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

// Load service wallet from feePayer.json for service-based endpoints
const feePayerSecretKey = require("../../feePayer.json");
const serviceWallet = Keypair.fromSecretKey(new Uint8Array(feePayerSecretKey));

// Helper to make DareConfiguration objects
const makeConfig = () => ({
  feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
  tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
  darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
  darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
});

// Factory helper for DareAcceptService
const createDareAcceptService = () =>
  new DareAcceptService(connection, makeConfig(), serviceWallet);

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

router.get("/dares/list", async (req: Request, res: Response) => {
  try {
    let statusFilter = (req.query.status as string | undefined)?.toLowerCase();
    const creatorFilter = req.query.creator as string | undefined;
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
          "[ADMIN-LIST] Ignoring submissionStatus because status is not accepted"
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
      const allowedStatuses = [
        "open",
        "accepted",
        "completed",
        "unverified",
        "failed",
        "censored"
      ];
      const isAllowedStatus = allowedStatuses.includes(i.dareStatus);
      const isBanned = i.tradeStatus === "banned";
      return isAllowedStatus && !i.isBlocked && !isBanned;
    });

    // Optional filters --------------------------------------------------
    // Special handling for "expired" status filter
    if (statusFilter === "expired") {
      // Only return open dares that are expired
      items = items.filter((i: any) => i.dareStatus === "open" && i.isExpired);
    } else {
      // Regular status filter
      if (statusFilter)
        items = items.filter((i: any) => i.dareStatus === statusFilter);
    }

    if (creatorFilter)
      items = items.filter((i: any) => i.creator === creatorFilter);

    // Filter out expired dares for 'open' status only unless includeExpired=true
    // Skip this filter if statusFilter is "expired" (we want expired dares in that case)
    if (!includeExpired && statusFilter !== "expired") {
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

    // First, fetch all submissions to get submitter wallets
    const allSubmissions = await prisma.dareSubmission.findMany({
      where: {
        dareMint: { in: dareMints },
      },
      select: {
        submitterWallet: true,
        dareMint: true,
      },
    });

    // Get list of submitter wallets from submissions
    const submitterWallets = allSubmissions
      .map((sub) => sub.submitterWallet)
      .filter((wallet): wallet is string => !!wallet);

    // Build where clause: active streams OR inactive streams for submitted wallets
    const streamWhereClause: any = {
      dareMint: { in: dareMints },
      isRejected: false, // Never include rejected streams
    };

    // If there are submissions, include streams for those wallets even if inactive
    if (submitterWallets.length > 0) {
      streamWhereClause.OR = [
        { active: true }, // Active streams (current attempts)
        {
          active: false,
          playerWallet: { in: submitterWallets }, // Inactive streams for submitted wallets
        },
      ];
    } else {
      // No submissions yet, only get active streams
      streamWhereClause.active = true;
    }

    // Fetch all streams for these dares (active + inactive for submissions)
    const streams = await prisma.liveStream.findMany({
      where: streamWhereClause,
      orderBy: {
        createdAt: "desc", // Most recent first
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
              duration: stream.assetDuration || null,
              recordedAt: stream.assetCreatedAt
                ? (stream.assetCreatedAt instanceof Date
                  ? stream.assetCreatedAt.toISOString()
                  : stream.assetCreatedAt)
                : null,
            }
            : null,
      });
    });

    // Submission filtering (only if submissionStatus is provided and status is accepted)
    if (submissionStatusFilter && statusFilter === "accepted") {
      const submissions = await prisma.dareSubmission.findMany({
        where: {
          dareMint: { in: dareMints },
        },
        orderBy: {
          submittedAt: "desc",
        },
      });

      // Create stream lookup map by playerWallet for each dare
      // Since streams are ordered by createdAt DESC, we only keep the first (most recent) stream per wallet
      const streamsByDareAndWallet = new Map<string, Map<string, any>>();
      streams.forEach((stream: any) => {
        if (!streamsByDareAndWallet.has(stream.dareMint!)) {
          streamsByDareAndWallet.set(stream.dareMint!, new Map());
        }
        if (stream.playerWallet !== null) {
          const streamMap = streamsByDareAndWallet.get(stream.dareMint!)!;
          // Only set if wallet not already in map (to keep the most recent stream)
          if (!streamMap.has(stream.playerWallet)) {
            streamMap.set(stream.playerWallet, stream);
          }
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
              duration: stream.assetDuration || null,
              recordedAt: stream.assetCreatedAt
                ? (stream.assetCreatedAt instanceof Date
                  ? stream.assetCreatedAt.toISOString()
                  : stream.assetCreatedAt)
                : null,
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

      // Filter dares based on submissionStatus, but attach ALL submissions to the response
      items = items.filter((dare: any) => {
        const dareSubmissions = submissionsByDare.get(dare.tokenMint) || [];

        // For "all" filter, include dares with submitters even if no submissions exist yet
        if (submissionStatusFilter === "all") {
          // Check if dare has any submitters (accepted players)
          const hasSubmitters = dare.submitters.some(
            (s: string | null) => s !== null
          );

          // Include dare if it has submitters OR submissions
          if (hasSubmitters || dareSubmissions.length > 0) {
            dare.submissions = dareSubmissions;
            dare.streams = streamsByDare.get(dare.tokenMint) || [];
            dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);
            return true;
          }
          return false;
        }

        // For specific status filters, require at least one submission
        if (dareSubmissions.length === 0) {
          return false;
        }

        // Check if dare has at least one submission matching the filter
        const hasMatchingSubmission = dareSubmissions.some(
          (sub: any) => sub.status === submissionStatusFilter
        );

        // Only include dare if it has at least one matching submission
        if (!hasMatchingSubmission) {
          return false;
        }

        // Attach ALL submissions (not filtered) and streams to dare
        dare.submissions = dareSubmissions;
        dare.streams = streamsByDare.get(dare.tokenMint) || [];
        dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);
        return true;
      });

      console.log(
        `[ADMIN-LIST] Filtered to ${items.length} dares with submissionStatus=${submissionStatusFilter}`
      );
    } else {
      // Fetch all submissions when no submissionStatus filter is provided
      const submissions = await prisma.dareSubmission.findMany({
        where: {
          dareMint: { in: dareMints },
        },
        orderBy: {
          submittedAt: "desc",
        },
      });

      // Create stream lookup map by playerWallet for each dare
      // Since streams are ordered by createdAt DESC, we only keep the first (most recent) stream per wallet
      const streamsByDareAndWallet = new Map<string, Map<string, any>>();
      streams.forEach((stream: any) => {
        if (!streamsByDareAndWallet.has(stream.dareMint!)) {
          streamsByDareAndWallet.set(stream.dareMint!, new Map());
        }
        if (stream.playerWallet !== null) {
          const streamMap = streamsByDareAndWallet.get(stream.dareMint!)!;
          // Only set if wallet not already in map (to keep the most recent stream)
          if (!streamMap.has(stream.playerWallet)) {
            streamMap.set(stream.playerWallet, stream);
          }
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
              duration: stream.assetDuration || null,
              recordedAt: stream.assetCreatedAt
                ? (stream.assetCreatedAt instanceof Date
                  ? stream.assetCreatedAt.toISOString()
                  : stream.assetCreatedAt)
                : null,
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

      // Attach streams and submissions to all dares
      items.forEach((dare: any) => {
        dare.streams = streamsByDare.get(dare.tokenMint) || [];
        dare.hasActiveStream = dare.streams.some((s: any) => s.isActive);
        dare.submissions = submissionsByDare.get(dare.tokenMint) || [];
      });
    }

    // Fetch isFeatured, isDisabled, isAiRejected, and createdAt from database for all dares
    const dareRecords = await prisma.dare.findMany({
      where: {
        mint: { in: dareMints },
      },
      select: {
        mint: true,
        isFeatured: true,
        isDisabled: true,
        isAiRejected: true,
        createdAt: true,
      } as any,
    });

    // Create lookup maps
    const isFeaturedMap = new Map<string, boolean>();
    const isDisabledMap = new Map<string, boolean>();
    const isAiRejectedMap = new Map<string, boolean>();
    const createdAtMap = new Map<string, Date>();
    dareRecords.forEach((record: any) => {
      isFeaturedMap.set(record.mint, record.isFeatured);
      isDisabledMap.set(record.mint, record.isDisabled);
      isAiRejectedMap.set(record.mint, record.isAiRejected);
      createdAtMap.set(record.mint, record.createdAt);
    });

    // Attach isFeatured, isDisabled, isAiRejected, and createdAt to all dares
    items.forEach((dare: any) => {
      dare.isFeatured = isFeaturedMap.get(dare.tokenMint) || false;
      dare.isDisabled = isDisabledMap.get(dare.tokenMint) || false;
      dare.isAiRejected = isAiRejectedMap.get(dare.tokenMint) || false;
      dare.createdAt = createdAtMap.get(dare.tokenMint) || null;
    });

    // Filter out disabled dares by default (unless includeDisabled=true)
    if (!includeDisabled) {
      items = items.filter((dare: any) => !dare.isDisabled);
    }

    // Sort by createdAt (newest first), fallback to tokenMint for stability
    items.sort((a: any, b: any) => {
      const dateA = new Date(a.createdAt || 0).getTime();
      const dateB = new Date(b.createdAt || 0).getTime();
      if (dateB !== dateA) return dateB - dateA; // Newest first
      return a.tokenMint.localeCompare(b.tokenMint); // Fallback for stability
    });

    // Pagination via cursor --------------------------------------------
    if (cursor) {
      const idx = items.findIndex((i: any) => i.tokenMint === cursor);
      if (idx >= 0) items = items.slice(idx + 1);
    }

    // Apply limit
    items = items.slice(0, limit);

    res.json({ success: true, data: items });
  } catch (err) {
    console.error("Error in /api/admin/list:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /api/admin/stats
 * Returns aggregate statistics about dares
 *
 * Response:
 * {
 *   success: true,
 *   data: {
 *     totalDares: number,
 *     activeDares: number,
 *     completedDares: number,
 *     unverifiedDares: number,
 *     totalPayoutLamports: string,
 *     averagePayoutLamports: string
 *   }
 * }
 */
router.get("/dares/stats", async (req: Request, res: Response) => {
  try {
    // Execute all queries in parallel for performance
    const [
      totalDares,
      activeDares,
      completedDares,
      unverifiedDares,
      payoutStats,
    ] = await Promise.all([
      // Total Dares - count all dares
      prisma.dare.count(),

      // Active Dares - status = 'accepted'
      prisma.dare.count({
        where: { status: "accepted" }
      }),

      // Completed Dares - status = 'completed'
      prisma.dare.count({
        where: { status: "completed" }
      }),

      // Unverified Dares - status = 'unverified'
      prisma.dare.count({
        where: { status: "unverified" }
      }),

      // Total Payout & Average Payout
      prisma.dare.aggregate({
        _sum: {
          payoutLamports: true,
        },
        _avg: {
          payoutLamports: true,
        },
      }),
    ]);

    // Format response with BigInt serialization
    const stats = {
      totalDares,
      activeDares,
      completedDares,
      unverifiedDares,
      totalPayoutLamports: payoutStats._sum.payoutLamports?.toString() || "0",
      averagePayoutLamports: payoutStats._avg.payoutLamports
        ? Math.floor(payoutStats._avg.payoutLamports).toString()
        : "0",
    };

    res.json({
      success: true,
      data: stats
    });
  } catch (err) {
    console.error("Error in /api/admin/stats:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /api/admin/dares/dashboard-stats
 * Returns comprehensive dashboard statistics including overview, time-series, and distribution data
 *
 * Response:
 * {
 *   success: true,
 *   data: {
 *     overview: { ... },
 *     timeSeries: { ... },
 *     distributions: { ... }
 *   }
 * }
 */
router.get("/dares/dashboard-stats", async (req: Request, res: Response) => {
  try {
    // Execute all queries in parallel for performance
    const [
      // Overview counts
      totalDares,
      activeDares,
      completedDares,
      failedDares,
      openDares,
      unverifiedDares,

      // Submission counts
      totalSubmissions,
      pendingSubmissions,
      approvedSubmissions,
      rejectedSubmissions,
      winnerSubmissions,

      // Stream counts
      totalStreams,
      activeStreams,

      // Donation stats
      donationStats,

      // Creators count
      uniqueCreators,

      // Payout stats
      payoutStats,

      // Time-series data (last 30 days)
      daresLast30Days,
      submissionsLast30Days,
      streamsLast30Days,

      // Distribution data
      daresByStatus,
      submissionsByStatus,
      topCreators,
    ] = await Promise.all([
      // Overview - Dare counts
      prisma.dare.count(),
      prisma.dare.count({ where: { status: "accepted" } }),
      prisma.dare.count({ where: { status: "completed" } }),
      prisma.dare.count({ where: { status: "failed" } }),
      prisma.dare.count({ where: { status: "open" } }),
      prisma.dare.count({ where: { status: "unverified" } }),

      // Overview - Submission counts
      prisma.dareSubmission.count(),
      prisma.dareSubmission.count({ where: { status: "PENDING" } }),
      prisma.dareSubmission.count({ where: { status: "APPROVED" } }),
      prisma.dareSubmission.count({ where: { status: "REJECTED" } }),
      prisma.dareSubmission.count({ where: { status: "WINNER" } }),

      // Overview - Stream counts
      prisma.liveStream.count(),
      prisma.liveStream.count({ where: { active: true, isRejected: false } }),

      // Overview - Donation stats
      prisma.donation.aggregate({
        _sum: { lamports: true },
        _count: true,
      }),

      // Overview - Unique creators
      prisma.dare.groupBy({
        by: ["creator"],
      }),

      // Overview - Payout stats
      prisma.dare.aggregate({
        _sum: { payoutLamports: true },
        _avg: { payoutLamports: true },
      }),

      // Time-series - Dares created last 30 days
      prisma.$queryRaw`
        SELECT 
          DATE("createdAt") as date,
          COUNT(*)::int as count
        FROM "Dare"
        WHERE "createdAt" >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY DATE("createdAt")
        ORDER BY date ASC
      `,

      // Time-series - Submissions last 30 days
      prisma.$queryRaw`
        SELECT 
          DATE("submittedAt") as date,
          COUNT(*)::int as count
        FROM "DareSubmission"
        WHERE "submittedAt" >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY DATE("submittedAt")
        ORDER BY date ASC
      `,

      // Time-series - Streams created last 30 days
      prisma.$queryRaw`
        SELECT 
          DATE("createdAt") as date,
          COUNT(*)::int as count
        FROM "LiveStream"
        WHERE "createdAt" >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY DATE("createdAt")
        ORDER BY date ASC
      `,

      // Distribution - Dares by status
      prisma.dare.groupBy({
        by: ["status"],
        _count: true,
      }),

      // Distribution - Submissions by status
      prisma.dareSubmission.groupBy({
        by: ["status"],
        _count: true,
      }),

      // Distribution - Top 10 creators by dare count
      prisma.$queryRaw`
        SELECT 
          creator,
          COUNT(*)::int as dare_count
        FROM "Dare"
        GROUP BY creator
        ORDER BY dare_count DESC
        LIMIT 10
      `,
    ]);

    // Fill in missing dates for time-series data with 0 counts
    const fillTimeSeries = (data: any[]): any[] => {
      const result: any[] = [];
      const dataMap = new Map(data.map((d) => [d.date.toISOString().split('T')[0], d.count]));

      // Generate last 30 days
      for (let i = 29; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);
        const dateStr = date.toISOString().split('T')[0];

        result.push({
          date: dateStr,
          count: dataMap.get(dateStr) || 0,
        });
      }

      return result;
    };

    // Process time-series data
    const daresTimeSeries = fillTimeSeries(daresLast30Days as any[]);
    const submissionsTimeSeries = fillTimeSeries(submissionsLast30Days as any[]);
    const streamsTimeSeries = fillTimeSeries(streamsLast30Days as any[]);

    // Process distribution data
    const dareStatusDistribution = daresByStatus.map((item: any) => ({
      status: item.status,
      count: item._count,
    }));

    const submissionStatusDistribution = submissionsByStatus.map((item: any) => ({
      status: item.status,
      count: item._count,
    }));

    // Process top creators
    const topCreatorsList = (topCreators as any[]).map((item: any) => ({
      creator: item.creator,
      dareCount: item.dare_count,
    }));

    // Payout range distribution
    const payoutRanges = await prisma.$queryRaw`
      SELECT 
        CASE
          WHEN "payoutLamports" < 1000000000 THEN '< 1 SOL'
          WHEN "payoutLamports" < 5000000000 THEN '1-5 SOL'
          WHEN "payoutLamports" < 10000000000 THEN '5-10 SOL'
          WHEN "payoutLamports" < 50000000000 THEN '10-50 SOL'
          ELSE '> 50 SOL'
        END as range,
        COUNT(*)::int as count
      FROM "Dare"
      GROUP BY 1
      ORDER BY MIN("payoutLamports")
    `;

    // Format response
    const dashboardStats = {
      overview: {
        // Dare counts
        totalDares,
        activeDares,
        completedDares,
        failedDares,
        openDares,
        unverifiedDares,

        // Submission counts
        totalSubmissions,
        pendingSubmissions,
        approvedSubmissions,
        rejectedSubmissions,
        winnerSubmissions,

        // Stream counts
        totalStreams,
        activeStreams,

        // Donation stats
        totalDonations: donationStats._count,
        totalDonationLamports: donationStats._sum.lamports?.toString() || "0",

        // Creator count
        totalCreators: uniqueCreators.length,

        // Payout stats
        totalPayoutLamports: payoutStats._sum.payoutLamports?.toString() || "0",
        averagePayoutLamports: payoutStats._avg.payoutLamports
          ? Math.floor(payoutStats._avg.payoutLamports).toString()
          : "0",
      },
      timeSeries: {
        dares: daresTimeSeries,
        submissions: submissionsTimeSeries,
        streams: streamsTimeSeries,
      },
      distributions: {
        dareStatus: dareStatusDistribution,
        submissionStatus: submissionStatusDistribution,
        topCreators: topCreatorsList,
        payoutRanges: payoutRanges as any[],
      },
    };

    res.json({
      success: true,
      data: dashboardStats,
    });
  } catch (err) {
    console.error("Error in /api/admin/dares/dashboard-stats:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});


/**
 * GET /api/admin/dare/:tokenMint
 * Fetch a single dare by token mint with exact same structure as /dares/list array items
 * Uses DareAcceptService for data fetching, transforms response to match list format
 */
router.get("/dare/:tokenMint", async (req: Request, res: Response) => {
  try {
    const { tokenMint } = req.params;

    // Validate token mint format
    try {
      new PublicKey(tokenMint);
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid token mint format",
      });
    }

    // Use DareAcceptService to fetch dare state
    const acceptService = createDareAcceptService();
    const response = await acceptService.getDareState({ tokenMint });

    if (!response.success || !response.dareState) {
      return res.status(404).json({
        success: false,
        error: response.error || "Dare not found",
      });
    }

    const { dareState } = response;

    // Cast dbDare to access additional fields (type definition is outdated)
    const dbDare = dareState.dbDare as any;

    // Transform to match /dares/list structure
    const dare: any = {
      tokenMint: dareState.tokenMint,
      creator: dareState.creator,
      dareStatus: dareState.dareStatus,
      tradeStatus: dareState.tradeStatus,
      payout: dareState.payoutAmount,
      openTimestamp: Number(dareState.openTimestamp),
      openDuration: Number(dareState.openDuration),
      isBlocked: dareState.isBlocked,
      isTokenless: dareState.isTokenless ?? false,
      submitters: dareState.submitters,
      ipfsCid: dbDare?.ipfsCid || "",
      isExpired: dareState.hasExpired,
      isFeatured: dbDare?.isFeatured ?? false,
      isDisabled: dbDare?.isDisabled ?? false,
      hasActiveStream: dbDare?.hasActiveStream ?? false,
      streams: dbDare?.streams || [],
      submissions: dareState.submissions || [],
    };

    res.json({
      success: true,
      data: dare,
    });
  } catch (err) {
    console.error("Error in /api/admin/dare/:tokenMint:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * POST /api/admin/profiles/batch
 * Get profile information for multiple wallet addresses
 * 
 * Request Body:
 * {
 *   wallets: string[] // Array of wallet addresses
 * }
 * 
 * Response:
 * {
 *   success: true,
 *   data: Array<{
 *     wallet: string,
 *     username: string | null,
 *     displayName: string | null,
 *     avatarCid: string | null,
 *     twitter: string | null
 *   }>
 * }
 */
router.post("/profiles/batch", async (req: Request, res: Response) => {
  try {
    const { wallets } = req.body;

    // Validate wallets parameter
    if (!wallets || !Array.isArray(wallets)) {
      return res.status(400).json({
        success: false,
        error: "wallets must be an array of wallet addresses",
      });
    }

    // Validate array is not empty
    if (wallets.length === 0) {
      return res.status(400).json({
        success: false,
        error: "wallets array cannot be empty",
      });
    }

    // Validate array size (max 1000 wallets to prevent abuse)
    if (wallets.length > 1000) {
      return res.status(400).json({
        success: false,
        error: "Cannot request more than 1000 wallets at once",
      });
    }

    // Validate all wallets are strings
    if (!wallets.every((w) => typeof w === "string")) {
      return res.status(400).json({
        success: false,
        error: "All wallet addresses must be strings",
      });
    }

    // Validate wallet address formats (Solana public keys)
    const invalidWallets: string[] = [];
    wallets.forEach((wallet: string) => {
      try {
        new PublicKey(wallet);
      } catch {
        invalidWallets.push(wallet);
      }
    });

    if (invalidWallets.length > 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address format",
        invalidWallets: invalidWallets.slice(0, 10), // Return first 10 invalid wallets
      });
    }

    // Fetch profiles for all wallets
    const profiles = await prisma.profile.findMany({
      where: {
        wallet: { in: wallets },
      },
      select: {
        wallet: true,
        username: true,
        displayName: true,
        avatarCid: true,
        twitter: true,
      },
    });

    // Create a map for quick lookup
    const profileMap = new Map(
      profiles.map((p) => [p.wallet, p])
    );

    // Build response array maintaining the order of input wallets
    // Include null entries for wallets without profiles
    const data = wallets.map((wallet: string) => {
      const profile = profileMap.get(wallet);
      return {
        wallet,
        username: profile?.username || null,
        displayName: profile?.displayName || null,
        avatarCid: profile?.avatarCid || null,
        twitter: profile?.twitter || null,
      };
    });

    console.log(`[ADMIN-PROFILES-BATCH] Fetched profiles for ${profiles.length}/${wallets.length} wallets`);

    res.json({
      success: true,
      data,
    });
  } catch (err) {
    console.error("Error in /api/admin/profiles/batch:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /api/admin/analytics/current
 * Get current active visitors (realtime)
 */
router.get("/analytics/current", async (req: Request, res: Response) => {
  try {
    if (!analyticsService.isAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Analytics service not configured",
      });
    }

    const currentVisitors = await analyticsService.getCurrentVisitors();

    res.json({
      success: true,
      data: {
        currentVisitors,
      },
    });
  } catch (err) {
    console.error("Error in /api/admin/analytics/current:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /api/admin/analytics/visitors
 * Get historical visitor stats
 * Query params:
 *   - days: number of days to fetch (default: 30)
 */
router.get("/analytics/visitors", async (req: Request, res: Response) => {
  try {
    if (!analyticsService.isAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Analytics service not configured",
      });
    }

    const days = req.query.days
      ? Math.max(1, Math.min(90, Number(req.query.days)))
      : 30;

    const dailyVisitors = await analyticsService.getDailyVisitors(days);

    res.json({
      success: true,
      data: {
        dailyVisitors,
      },
    });
  } catch (err) {
    console.error("Error in /api/admin/analytics/visitors:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

/**
 * GET /api/admin/analytics/overview
 * Get complete analytics overview
 * Query params:
 *   - days: number of days to fetch (default: 30)
 */
router.get("/analytics/overview", async (req: Request, res: Response) => {
  try {
    if (!analyticsService.isAvailable()) {
      return res.status(503).json({
        success: false,
        error: "Analytics service not configured",
      });
    }

    const days = req.query.days
      ? Math.max(1, Math.min(90, Number(req.query.days)))
      : 30;

    const overview = await analyticsService.getOverview(days);

    res.json({
      success: true,
      data: overview,
    });
  } catch (err) {
    console.error("Error in /api/admin/analytics/overview:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "internal",
    });
  }
});

export default router;
