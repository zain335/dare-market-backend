import { PublicKey } from "@solana/web3.js";
import express from "express";
import { prisma } from "../db/prisma-client";
import { authenticatePrivyToken } from "../middleware/auth-middleware";
import { validateWalletOwnership } from "../middleware/wallet-validation-middleware";

const router = express.Router();

// ============================================================================
// Validation Helpers
// ============================================================================

function isValidWallet(wallet: string): boolean {
  try {
    new PublicKey(wallet);
    return true;
  } catch {
    return false;
  }
}

function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

function isValidUsername(username: string): boolean {
  // Username: 3-30 chars, alphanumeric + underscore, must start with letter/number
  const usernameRegex = /^[a-zA-Z0-9][a-zA-Z0-9_]{2,29}$/;
  return usernameRegex.test(username);
}

function validateProfileData(
  data: any,
  isCreate: boolean = false
): { valid: boolean; error?: string } {
  if (data.username !== undefined && !isValidUsername(data.username)) {
    return {
      valid: false,
      error:
        "username must be 3-30 chars, alphanumeric + underscore, start with letter/number",
    };
  }

  // Email validation (optional but must be valid if provided)
  if (
    data.email !== undefined &&
    data.email !== null &&
    !isValidEmail(data.email)
  ) {
    return { valid: false, error: "invalid email format" };
  }

  // AuthMode validation (must be valid enum value if provided)
  if (data.authMode !== undefined && data.authMode !== null) {
    const validAuthModes = ["email", "twitter", "wallet"];
    if (!validAuthModes.includes(data.authMode)) {
      return {
        valid: false,
        error: `authMode must be one of: ${validAuthModes.join(", ")}`,
      };
    }
  }

  // AuthIdentifier validation (required if authMode is provided)
  if (data.authMode && !data.authIdentifier) {
    return {
      valid: false,
      error: "authIdentifier is required when authMode is provided",
    };
  }

  // DisclaimerStatus validation (must be valid enum value if provided)
  if (data.disclaimerStatus !== undefined && data.disclaimerStatus !== null) {
    const validDisclaimerStatuses = ["pending", "accepted", "rejected"];
    if (!validDisclaimerStatuses.includes(data.disclaimerStatus)) {
      return {
        valid: false,
        error: `disclaimerStatus must be one of: ${validDisclaimerStatuses.join(
          ", "
        )}`,
      };
    }
  }

  // ShortBio length validation
  if (
    data.shortBio !== undefined &&
    data.shortBio !== null &&
    data.shortBio.length > 160
  ) {
    return { valid: false, error: "shortBio must be 160 characters or less" };
  }

  // Social media handle validation (max 64 chars)
  const socialFields = [
    "instagram",
    "twitter",
    "facebook",
    "youtube",
    "discord",
    "tiktok",
  ];
  for (const field of socialFields) {
    if (
      data[field] !== undefined &&
      data[field] !== null &&
      data[field].length > 64
    ) {
      return { valid: false, error: `${field} must be 64 characters or less` };
    }
  }

  return { valid: true };
}

// ============================================================================
// Routes
// ============================================================================

/**
 * GET /
 * Retrieve a profile by wallet or username
 * Query params: ?wallet=... OR ?username=...
 */
router.get("/:wallet", async (req, res) => {
  try {
    const { username } = req.query;
    const { wallet } = req.params;

    if (!wallet && !username) {
      return res.status(400).json({
        success: false,
        error: "wallet or username query parameter required",
      });
    }

    let profile;
    let profileWallet: string = "";

    if (wallet) {
      if (!isValidWallet(wallet as string)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid wallet address" });
      }
      profile = await prisma.profile.findUnique({
        where: { wallet: wallet as string },
      });
      profileWallet = wallet as string;
    } else if (username) {
      if (!isValidUsername(username as string)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid username format" });
      }
      profile = await prisma.profile.findUnique({
        where: { username: username as string },
      });
      if (profile) {
        profileWallet = profile.wallet;
      }
    }

    if (!profile || !profileWallet) {
      return res
        .status(404)
        .json({ success: false, error: "Profile not found" });
    }

    // Fetch dares stats
    const daresCreated = await prisma.dare.count({
      where: { creator: profileWallet },
    });

    const daresCompleted = await prisma.dareSubmission.count({
      where: {
        submitterWallet: profileWallet,
        status: {
          in: ["APPROVED", "WINNER"],
        },
      },
    });

    // Calculate total earnings from winning submissions
    const winningSubmissions = await prisma.dareSubmission.findMany({
      where: {
        submitterWallet: profileWallet,
        status: "WINNER",
        Dare: {
          status: "completed",
        },
      },
      select: {
        Dare: {
          select: {
            payoutLamports: true,
          },
        },
      },
    });

    // Sum up all earnings from winning submissions
    let totalEarnings = 0n;
    for (const submission of winningSubmissions) {
      totalEarnings += submission.Dare.payoutLamports;
    }

    // Add stats to profile response
    const profileWithStats = {
      ...profile,
      stats: {
        daresCreated,
        daresCompleted,
        totalEarnings: totalEarnings.toString(), // Convert bigint to string for JSON
      },
    };

    res.json({ success: true, profile: profileWithStats });
  } catch (err) {
    console.error("Get profile error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

/**
 * GET /check-availability
 * Check if username or email is available
 * Query params: ?username=foo or ?email=bar
 */
router.get("/check-availability", async (req, res) => {
  try {
    const { username, email } = req.query;

    if (!username && !email) {
      return res
        .status(400)
        .json({ success: false, error: "username or email required" });
    }

    const result: {
      username?: { available: boolean };
      email?: { available: boolean };
    } = {};

    if (username) {
      if (!isValidUsername(username as string)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid username format" });
      }
      const existing = await prisma.profile.findUnique({
        where: { username: username as string },
      });
      result.username = { available: !existing };
    }

    if (email) {
      if (!isValidEmail(email as string)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid email format" });
      }
      const existing = await prisma.profile.findUnique({
        where: { email: email as string },
      });
      result.email = { available: !existing };
    }

    res.json({ success: true, ...result });
  } catch (err) {
    console.error("Check availability error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

/**
 * POST /
 * Create or update profile (UPSERT)
 * Required: wallet
 * Optional: username and all other fields
 *
 * This endpoint performs an upsert:
 * - If profile exists for wallet → update provided fields
 * - If profile doesn't exist → create new profile (all fields optional)
 */
router.post("/:wallet",authenticatePrivyToken,validateWalletOwnership, async (req, res) => {
  try {
    const {
      username,
      displayName,
      shortBio,
      profileBio,
      email,
      avatarCid,
      bannerCid,
      offlineBannerCid,
      authMode,
      authIdentifier,
      disclaimerStatus,
      instagram,
      twitter,
      facebook,
      youtube,
      discord,
      tiktok,
    } = req.body;

    const { wallet } = req.params;

    // Validate wallet
    if (!wallet) {
      return res
        .status(400)
        .json({ success: false, error: "wallet is required" });
    }
    if (!isValidWallet(wallet)) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid wallet address" });
    }

 

    // Check if profile exists
    const existingProfile = await prisma.profile.findUnique({
      where: { wallet },
    });
    const isCreate = !existingProfile;

    // Validate profile data
    const validation = validateProfileData(req.body, isCreate);
    if (!validation.valid) {
      return res.status(400).json({ success: false, error: validation.error });
    }

    // Build update data (only include defined fields)
    const updateData: any = {};
    if (username !== undefined) updateData.username = username;
    if (displayName !== undefined) updateData.displayName = displayName;
    if (shortBio !== undefined) updateData.shortBio = shortBio;
    if (profileBio !== undefined) updateData.profileBio = profileBio;
    if (email !== undefined) updateData.email = email;
    // Image fields: FE sends empty string "" to remove; store as null and return null
    if (avatarCid !== undefined)
      updateData.avatarCid = avatarCid === "" ? null : avatarCid;
    if (bannerCid !== undefined)
      updateData.bannerCid = bannerCid === "" ? null : bannerCid;
    if (offlineBannerCid !== undefined)
      updateData.offlineBannerCid =
        offlineBannerCid === "" ? null : offlineBannerCid;
    if (authMode !== undefined) updateData.authMode = authMode;
    if (authIdentifier !== undefined)
      updateData.authIdentifier = authIdentifier;
    if (disclaimerStatus !== undefined)
      updateData.disclaimerStatus = disclaimerStatus;
    if (instagram !== undefined) updateData.instagram = instagram;
    if (twitter !== undefined) updateData.twitter = twitter;
    if (facebook !== undefined) updateData.facebook = facebook;
    if (youtube !== undefined) updateData.youtube = youtube;
    if (discord !== undefined) updateData.discord = discord;
    if (tiktok !== undefined) updateData.tiktok = tiktok;

    // Build create data (username is now optional)
    // For upsert, we always need a create object even when updating
    let createData: any;

    if (isCreate) {
      // Creating new profile - username is optional; image fields already normalized above
      createData = { wallet, ...updateData };
    } else {
      // Updating existing profile - use existing username if not provided
      createData = {
        wallet,
        username: username !== undefined ? username : existingProfile.username,
        ...updateData,
      };
    }

    try {
      const profile = await prisma.profile.upsert({
        where: { wallet },
        update: updateData,
        create: createData,
      });

      res.json({ success: true, profile });
    } catch (err: any) {
      // Handle unique constraint violations
      if (err.code === "P2002") {
        const field = err.meta?.target?.[0] || "field";
        return res.status(409).json({
          success: false,
          error: `${field} already exists`,
        });
      }
      throw err;
    }
  } catch (err) {
    console.error("Upsert profile error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

/**
 * GET /graph/:wallet
 * Get graph data for different metrics
 * Query params:
 *   - metric: "daresCompleted" | "earnings" | "donations" | "daresCreated" | "streamingTime" (default: "daresCompleted")
 *   - timeframe: "7d" | "15d" | "30d" (default: "30d")
 */
router.get("/graph/:wallet",authenticatePrivyToken,validateWalletOwnership, async (req, res) => {
  try {
    const { wallet } = req.params;
    const { metric = "daresCompleted", timeframe = "30d" } = req.query;

    if (!wallet) {
      return res.status(400).json({
        success: false,
        error: "wallet parameter required",
      });
    }

    if (!isValidWallet(wallet)) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address",
      });
    }


    // Validate metric
    const validMetrics = [
      "daresCompleted",
      "earnings",
      "donations",
      "daresCreated",
      "streamingTime",
    ];
    if (!validMetrics.includes(metric as string)) {
      return res.status(400).json({
        success: false,
        error: `Invalid metric. Must be one of: ${validMetrics.join(", ")}`,
      });
    }

    // Calculate date filter based on timeframe
    let dateFilter: Date | null = null;
    const now = new Date();
    const timeframeStr = timeframe as string;

    switch (timeframeStr) {
      case "7d":
        dateFilter = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "15d":
        dateFilter = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
        break;
      case "30d":
        dateFilter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      default:
        dateFilter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    const dateWhereClause = dateFilter ? { gte: dateFilter } : undefined;
    const graphDays = parseInt(timeframeStr.replace("d", "")) || 30;
    const graphDataPoints = Math.min(graphDays, 30); // Limit to 30 points for chart

    let graphData: Array<{ date: string; value: number }> = [];

    switch (metric) {
      case "daresCompleted": {
        // Get all completed submissions for the graph time period
        const graphStartDate =
          dateFilter ||
          new Date(now.getTime() - graphDays * 24 * 60 * 60 * 1000);
        const allSubmissions = await prisma.dareSubmission.findMany({
          where: {
            submitterWallet: wallet,
            status: {
              in: ["APPROVED", "WINNER"],
            },
            submittedAt: dateWhereClause ? { gte: graphStartDate } : undefined,
          },
          select: {
            submittedAt: true,
          },
        });

        // Create a map of date to count
        const dateMap = new Map<string, number>();
        allSubmissions.forEach((sub) => {
          const date = sub.submittedAt.toISOString().split("T")[0];
          dateMap.set(date, (dateMap.get(date) || 0) + 1);
        });

        // Generate graph data points
        const interval = Math.max(1, Math.ceil(graphDays / graphDataPoints));
        for (let i = 0; i < graphDataPoints; i++) {
          const date = new Date(graphStartDate);
          date.setDate(date.getDate() + i * interval);
          const dateStr = date.toISOString().split("T")[0];

          let value = 0;
          for (let j = 0; j < interval; j++) {
            const checkDate = new Date(date);
            checkDate.setDate(checkDate.getDate() + j);
            const checkDateStr = checkDate.toISOString().split("T")[0];
            value += dateMap.get(checkDateStr) || 0;
          }

          graphData.push({ date: dateStr, value });
        }
        break;
      }

      case "earnings": {
        // Get earnings from winning submissions grouped by completion date
        const graphStartDate =
          dateFilter ||
          new Date(now.getTime() - graphDays * 24 * 60 * 60 * 1000);
        const winningSubmissions = await prisma.dareSubmission.findMany({
          where: {
            submitterWallet: wallet,
            status: "WINNER",
            Dare: {
              status: "completed",
              successTime: dateWhereClause
                ? { gte: graphStartDate }
                : undefined,
            },
          },
          select: {
            Dare: {
              select: {
                playerPayout: true,
                successTime: true,
              },
            },
          },
        });

        // Group by date and sum earnings
        const earningsMap = new Map<string, bigint>();
        winningSubmissions.forEach((sub) => {
          if (sub.Dare.successTime) {
            const date = sub.Dare.successTime.toISOString().split("T")[0];
            const current = earningsMap.get(date) || 0n;
            earningsMap.set(date, current + sub.Dare.playerPayout);
          }
        });

        // Generate graph data points
        const interval = Math.max(1, Math.ceil(graphDays / graphDataPoints));
        for (let i = 0; i < graphDataPoints; i++) {
          const date = new Date(graphStartDate);
          date.setDate(date.getDate() + i * interval);
          const dateStr = date.toISOString().split("T")[0];

          let totalEarnings = 0n;
          for (let j = 0; j < interval; j++) {
            const checkDate = new Date(date);
            checkDate.setDate(checkDate.getDate() + j);
            const checkDateStr = checkDate.toISOString().split("T")[0];
            totalEarnings += earningsMap.get(checkDateStr) || 0n;
          }

          // Convert lamports to SOL for display
          const solValue = Number(totalEarnings) / 1e9;
          graphData.push({ date: dateStr, value: solValue });
        }
        break;
      }

      case "donations": {
        // Get donations received grouped by date
        const graphStartDate =
          dateFilter ||
          new Date(now.getTime() - graphDays * 24 * 60 * 60 * 1000);
        const donations = await prisma.donation.findMany({
          where: {
            recipient: wallet,
            status: "CONFIRMED",
            confirmedAt: dateWhereClause ? { gte: graphStartDate } : undefined,
          },
          select: {
            lamports: true,
            confirmedAt: true,
          },
        });

        // Group by date and sum donations
        const donationsMap = new Map<string, bigint>();
        donations.forEach((donation) => {
          if (donation.confirmedAt) {
            const date = donation.confirmedAt.toISOString().split("T")[0];
            const current = donationsMap.get(date) || 0n;
            donationsMap.set(date, current + donation.lamports);
          }
        });

        // Generate graph data points
        const interval = Math.max(1, Math.ceil(graphDays / graphDataPoints));
        for (let i = 0; i < graphDataPoints; i++) {
          const date = new Date(graphStartDate);
          date.setDate(date.getDate() + i * interval);
          const dateStr = date.toISOString().split("T")[0];

          let totalDonations = 0n;
          for (let j = 0; j < interval; j++) {
            const checkDate = new Date(date);
            checkDate.setDate(checkDate.getDate() + j);
            const checkDateStr = checkDate.toISOString().split("T")[0];
            totalDonations += donationsMap.get(checkDateStr) || 0n;
          }

          // Convert lamports to SOL for display
          const solValue = Number(totalDonations) / 1e9;
          graphData.push({ date: dateStr, value: solValue });
        }
        break;
      }

      case "daresCreated": {
        // Get dares created grouped by date
        const graphStartDate =
          dateFilter ||
          new Date(now.getTime() - graphDays * 24 * 60 * 60 * 1000);
        const dares = await prisma.dare.findMany({
          where: {
            creator: wallet,
            createdAt: dateWhereClause ? { gte: graphStartDate } : undefined,
          },
          select: {
            createdAt: true,
          },
        });

        // Group by date
        const dateMap = new Map<string, number>();
        dares.forEach((dare) => {
          const date = dare.createdAt.toISOString().split("T")[0];
          dateMap.set(date, (dateMap.get(date) || 0) + 1);
        });

        // Generate graph data points
        const interval = Math.max(1, Math.ceil(graphDays / graphDataPoints));
        for (let i = 0; i < graphDataPoints; i++) {
          const date = new Date(graphStartDate);
          date.setDate(date.getDate() + i * interval);
          const dateStr = date.toISOString().split("T")[0];

          let value = 0;
          for (let j = 0; j < interval; j++) {
            const checkDate = new Date(date);
            checkDate.setDate(checkDate.getDate() + j);
            const checkDateStr = checkDate.toISOString().split("T")[0];
            value += dateMap.get(checkDateStr) || 0;
          }

          graphData.push({ date: dateStr, value });
        }
        break;
      }

      case "streamingTime": {
        // Get streaming time grouped by date
        const graphStartDate =
          dateFilter ||
          new Date(now.getTime() - graphDays * 24 * 60 * 60 * 1000);
        const streams = await prisma.liveStream.findMany({
          where: {
            playerWallet: wallet,
            assetCreatedAt: dateWhereClause
              ? { gte: graphStartDate }
              : undefined,
            assetDuration: { not: null },
          },
          select: {
            assetDuration: true,
            assetCreatedAt: true,
          },
        });

        // Group by date and sum duration (in seconds)
        const timeMap = new Map<string, number>();
        streams.forEach((stream) => {
          if (stream.assetCreatedAt && stream.assetDuration) {
            const date = stream.assetCreatedAt.toISOString().split("T")[0];
            const current = timeMap.get(date) || 0;
            // Sum total seconds
            timeMap.set(date, current + stream.assetDuration);
          }
        });

        // Generate graph data points
        const interval = Math.max(1, Math.ceil(graphDays / graphDataPoints));
        for (let i = 0; i < graphDataPoints; i++) {
          const date = new Date(graphStartDate);
          date.setDate(date.getDate() + i * interval);
          const dateStr = date.toISOString().split("T")[0];

          let totalSeconds = 0;
          for (let j = 0; j < interval; j++) {
            const checkDate = new Date(date);
            checkDate.setDate(checkDate.getDate() + j);
            const checkDateStr = checkDate.toISOString().split("T")[0];
            totalSeconds += timeMap.get(checkDateStr) || 0;
          }

          graphData.push({ date: dateStr, value: totalSeconds });
        }
        break;
      }
    }

    res.json({
      success: true,
      data: {
        metric: metric as string,
        timeframe: timeframeStr,
        graphData,
      },
    });
  } catch (err) {
    console.error("Get graph data error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

/**
 * GET /stats/:wallet
 * Get comprehensive user statistics including dares, earnings, streaming, and graph data
 */
router.get("/stats/:wallet",authenticatePrivyToken,validateWalletOwnership, async (req, res) => {
  try {
    const { wallet } = req.params;
    const { timeframe } = req.query; // Optional: "7d", "15d", "30d" (default: "30d")

    if (!wallet) {
      return res.status(400).json({
        success: false,
        error: "wallet parameter required",
      });
    }

    if (!isValidWallet(wallet)) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address",
      });
    }

    // Calculate date filter based on timeframe
    let dateFilter: Date | null = null;
    const now = new Date();
    const timeframeStr = (timeframe as string) || "30d";

    switch (timeframeStr) {
      case "7d":
        dateFilter = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case "15d":
        dateFilter = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
        break;
      case "30d":
        dateFilter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      default:
        dateFilter = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Build where clauses with optional date filter
    const dateWhereClause = dateFilter ? { gte: dateFilter } : undefined;

    // 1. Dares Created
    const daresCreatedWhere: any = { creator: wallet };
    if (dateWhereClause) {
      daresCreatedWhere.createdAt = dateWhereClause;
    }
    const daresCreated = await prisma.dare.count({
      where: daresCreatedWhere,
    });

    // 2. Dares Completed (submissions with APPROVED or WINNER status)
    const daresCompletedWhere: any = {
      submitterWallet: wallet,
      status: {
        in: ["APPROVED", "WINNER"],
      },
    };
    if (dateWhereClause) {
      daresCompletedWhere.submittedAt = dateWhereClause;
    }
    const daresCompleted = await prisma.dareSubmission.count({
      where: daresCompletedWhere,
    });

    // 3. Dares Attempted (count unique dares from streams)
    const streamsWhere: any = { playerWallet: wallet };
    if (dateWhereClause) {
      streamsWhere.createdAt = dateWhereClause;
    }
    const userStreams = await prisma.liveStream.findMany({
      where: streamsWhere,
      select: {
        dareMint: true,
      },
    });
    const uniqueDares = new Set(
      userStreams.filter((s) => s.dareMint).map((s) => s.dareMint!)
    );
    const daresAttempted = uniqueDares.size;

    // 4. Base Earnings (from winning submissions)
    const winningSubmissionsWhere: any = {
      submitterWallet: wallet,
      status: "WINNER",
      Dare: {
        status: "completed",
      },
    };
    if (dateWhereClause) {
      winningSubmissionsWhere.Dare.successTime = dateWhereClause;
    }
    const winningSubmissions = await prisma.dareSubmission.findMany({
      where: winningSubmissionsWhere,
      select: {
        Dare: {
          select: {
            playerPayout: true,
          },
        },
      },
    });

    let baseEarnings = 0n;
    for (const submission of winningSubmissions) {
      baseEarnings += submission.Dare.playerPayout;
    }

    // 5. Donations Received
    const donationsWhere: any = {
      recipient: wallet,
      status: "CONFIRMED",
    };
    if (dateWhereClause) {
      donationsWhere.confirmedAt = dateWhereClause;
    }
    const donations = await prisma.donation.findMany({
      where: donationsWhere,
      select: {
        lamports: true,
      },
    });

    let donationsReceived = 0n;
    for (const donation of donations) {
      donationsReceived += donation.lamports;
    }

    // 6. Streaming Statistics
    const streamingStreams = await prisma.liveStream.findMany({
      where: streamsWhere,
      select: {
        assetDuration: true,
      },
    });

    const totalSeconds = streamingStreams.reduce(
      (sum, stream) => sum + (stream.assetDuration || 0),
      0
    );

    // Format response (graph data is now decoupled - use /graph endpoint)
    res.json({
      success: true,
      stats: {
        daresCreated,
        daresCompleted,
        daresAttempted,
        baseEarnings: baseEarnings.toString(),
        topUpEarnings: "0", // Not tracked yet
        donationsReceived: donationsReceived.toString(),
        totalEarnings: (baseEarnings + donationsReceived).toString(),
        streamingTime: totalSeconds, // Return single value in seconds for standardization
        averageViewers: 0, // Not available yet
        timeframe: timeframeStr,
      },
    });
  } catch (err) {
    console.error("Get stats error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

/**
 * DELETE /
 * Delete a profile
 * Query param: ?wallet=...
 */
router.delete("/",authenticatePrivyToken,validateWalletOwnership, async (req, res) => {
  try {
    const { wallet } = req.query;

    if (!wallet) {
      return res
        .status(400)
        .json({ success: false, error: "wallet query parameter required" });
    }

    if (!isValidWallet(wallet as string)) {
      return res
        .status(400)
        .json({ success: false, error: "Invalid wallet address" });
    }


    await prisma.profile.delete({ where: { wallet: wallet as string } });

    res.json({ success: true, message: "Profile deleted" });
  } catch (err: any) {
    if (err.code === "P2025") {
      return res
        .status(404)
        .json({ success: false, error: "Profile not found" });
    }
    console.error("Delete profile error:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal error",
    });
  }
});

export default router;
