import { prisma } from "../db/prisma-client";
import { LeaderboardRequest, LeaderboardStats } from "../types/leaderboard";

export class LeaderboardService {
  /**
   * Get leaderboard data based on category and timeframe
   */
  async getLeaderboard(
    request: LeaderboardRequest
  ): Promise<LeaderboardStats[]> {
    const { category, time, limit = 10 } = request;
    const timeFilter = this.getTimeFilter(time);

    switch (category) {
      case "completed":
        return this.getCompletedDaresLeaderboard(timeFilter, limit);
      case "created":
        return this.getCreatedDaresLeaderboard(timeFilter, limit);
      case "earnings":
        return this.getEarningsLeaderboard(timeFilter, limit);
      default:
        return this.getEarningsLeaderboard(timeFilter, limit);
    }
  }

  /**
   * Get users with most completed dares (as submitters with approved submissions)
   */
  private async getCompletedDaresLeaderboard(
    timeFilter: Date | null,
    limit: number
  ): Promise<LeaderboardStats[]> {
    // Build where clause for DareSubmission
    // Exclude blocked, banned, and disabled dares
    const submissionWhere: any = {
      status: {
        in: ["APPROVED", "WINNER"],
      },
      Dare: {
        status: "completed",
        isBlocked: false,
        isDisabled: false,
        
      },
    };

    // Apply time filter to dare completion time
    if (timeFilter) {
      submissionWhere.Dare = {
        ...submissionWhere.Dare,
        successTime: {
          gte: timeFilter,
        },
      };
    }

    // Group submissions by submitterWallet and count
    const results = await prisma.dareSubmission.groupBy({
      by: ["submitterWallet"],
      where: submissionWhere,
      _count: {
        submitterWallet: true,
      },
      orderBy: {
        _count: {
          submitterWallet: "desc",
        },
      },
      take: limit,
    });

    // Get wallets from results
    const wallets = results.map((r) => r.submitterWallet);

    // Calculate total payout for each wallet (only for dares they won as submitter0)
    // Exclude blocked, banned, and disabled dares
    const payoutWhere: any = {
      status: "completed",
      isBlocked: false,
      isDisabled: false,
    
      submitter0: {
        in: wallets,
      },
    };

    if (timeFilter) {
      payoutWhere.successTime = {
        gte: timeFilter,
      };
    }

    const payouts = await prisma.dare.groupBy({
      by: ["submitter0"],
      where: payoutWhere,
      _sum: {
        payoutLamports: true,
      },
    });

    // Create map of wallet -> total payout
    const payoutMap = new Map(
      payouts
        .filter((p) => p.submitter0 !== null)
        .map((p) => [p.submitter0!, p._sum.payoutLamports || 0n])
    );

    // Fetch profile data for each submitter
    const profiles = await prisma.profile.findMany({
      where: {
        wallet: {
          in: wallets,
        },
      },
      select: {
        wallet: true,
        username: true,
        displayName: true,
        avatarCid: true,
      },
    });

    const profileMap = new Map(profiles.map((p) => [p.wallet, p]));

    // Build response with count and totalPayout
    return results.map((result) => {
      const profile = profileMap.get(result.submitterWallet);
      const totalPayout = payoutMap.get(result.submitterWallet) || 0n;

      return {
        wallet: result.submitterWallet,
        username: profile?.username || null,
        displayName: profile?.displayName || null,
        avatarUrl: profile?.avatarCid || null,
        count: result._count.submitterWallet,
        totalPayout: totalPayout,
      };
    });
  }

  /**
   * Get users with most created dares
     * Excludes expired open dares from the count and totalPayout
   */
  private async getCreatedDaresLeaderboard(
    timeFilter: Date | null,
    limit: number
  ): Promise<LeaderboardStats[]> {
    // Build where clause
    const whereClause: any = {};

    // Apply time filter if provided
    if (timeFilter) {
      whereClause.createdAt = {
        gte: timeFilter,
      };
    }

    // Fetch all dares matching the time criteria
    const dares = await prisma.dare.findMany({
      where: whereClause,
      select: {
        creator: true,
        payoutLamports: true,
        status: true,
        openTimestamp: true,
        openDuration: true,
        isBlocked: true,
        isDisabled: true,
        tradeStatus: true,
      },
    });

    // Filter out blocked, banned, disabled, and expired open dares
    // This follows the same logic as dare-list-routes.ts
    const currentTimestamp = Math.floor(Date.now() / 1000);
    const validDares = dares.filter((dare) => {
      // Filter out blocked dares
      if (dare.isBlocked) {
        return false;
      }

      // Filter out disabled dares
      if (dare.isDisabled) {
        return false;
      }

      // Filter out banned dares
      if (dare.tradeStatus === "banned") {
        return false;
      }

      // Include all non-open dares (accepted, completed, unverified, failed)
      if (dare.status !== "open") {
        return true;
      }
      
      // For open dares, check if they're expired
      const openTimestampSeconds = Math.floor(dare.openTimestamp.getTime() / 1000);
      const openDurationSeconds = Number(dare.openDuration);
      const expirationTime = openTimestampSeconds + openDurationSeconds;
      
      // Exclude if expired (same logic as isDareExpired in dare-list-routes.ts)
      const isExpired = currentTimestamp > expirationTime;
      return !isExpired; // Include only non-expired open dares
    });

    // Group by creator and calculate stats
    const creatorStats = new Map<
      string,
      { count: number; totalPayout: bigint }
    >();

    for (const dare of validDares) {
      const current = creatorStats.get(dare.creator) || {
        count: 0,
        totalPayout: 0n,
      };
      creatorStats.set(dare.creator, {
        count: current.count + 1,
        totalPayout: current.totalPayout + dare.payoutLamports,
      });
    }

    // Sort by count descending and take top N
    const sortedCreators = Array.from(creatorStats.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, limit);

    // Fetch profile data for each creator
    const wallets = sortedCreators.map(([wallet]) => wallet);
    const profiles = await prisma.profile.findMany({
      where: {
        wallet: {
          in: wallets,
        },
      },
      select: {
        wallet: true,
        username: true,
        displayName: true,
        avatarCid: true,
      },
    });

    const profileMap = new Map(profiles.map((p) => [p.wallet, p]));

    return sortedCreators.map(([wallet, stats]) => {
      const profile = profileMap.get(wallet);
      return {
        wallet,
        username: profile?.username || null,
        displayName: profile?.displayName || null,
        avatarUrl: profile?.avatarCid || null,
        count: stats.count,
        totalPayout: stats.totalPayout,
      };
    });
  }

  /**
   * Get users with highest earnings (players who won dares - based on DareSubmission WINNER status)
   */
  private async getEarningsLeaderboard(
    timeFilter: Date | null,
    limit: number
  ): Promise<LeaderboardStats[]> {
    // Build where clause for DareSubmission
    // Exclude blocked, banned, and disabled dares
    const whereClause: any = {
      status: "WINNER",
      Dare: {
        status: "completed",
        isBlocked: false,
        isDisabled: false,
      
      },
    };

    // Apply time filter to dare completion time
    if (timeFilter) {
      whereClause.Dare = {
        ...whereClause.Dare,
        successTime: {
          gte: timeFilter,
        },
      };
    }

    // Get all winning submissions with dare payout info
    const winningSubmissions = await prisma.dareSubmission.findMany({
      where: whereClause,
      select: {
        submitterWallet: true,
        Dare: {
          select: {
            playerPayout: true,
            payoutLamports: true,
            isTokenless: true,
          },
        },
      },
    });

    // Aggregate by wallet
    const walletEarnings = new Map<
      string,
      { earnings: bigint; count: number }
    >();
    for (const submission of winningSubmissions) {
      const wallet = submission.submitterWallet;
      const current = walletEarnings.get(wallet) || {
        earnings: 0n,
        count: 0,
      };

      // Use payoutLamports for tokenless dares, playerPayout for regular dares
      const payout = submission.Dare.isTokenless
        ? submission.Dare.payoutLamports
        : submission.Dare.playerPayout;

      walletEarnings.set(wallet, {
        earnings: current.earnings + payout,
        count: current.count + 1,
      });
    }

    // Sort by earnings (descending) and take top N
    const sorted = Array.from(walletEarnings.entries())
      .sort((a, b) => {
        const diff = a[1].earnings - b[1].earnings;
        if (diff > 0n) return -1;
        if (diff < 0n) return 1;
        return 0;
      })
      .slice(0, limit);

    // Get wallets for profile fetch
    const wallets = sorted.map(([wallet]) => wallet);

    // Fetch profile data for each winner
    const profiles = await prisma.profile.findMany({
      where: {
        wallet: {
          in: wallets,
        },
      },
      select: {
        wallet: true,
        username: true,
        displayName: true,
        avatarCid: true,
      },
    });

    const profileMap = new Map(profiles.map((p) => [p.wallet, p]));

    // Build response
    return sorted.map(([wallet, data]) => {
      const profile = profileMap.get(wallet);
      return {
        wallet,
        username: profile?.username || null,
        displayName: profile?.displayName || null,
        avatarUrl: profile?.avatarCid || null,
        count: data.count,
        totalEarnings: data.earnings,
      };
    });
  }

  /**
   * Get date filter based on timeframe
   */
  private getTimeFilter(time: string): Date | null {
    const now = new Date();

    switch (time) {
      case "weekly":
        const weekAgo = new Date(now);
        weekAgo.setDate(now.getDate() - 7);
        return weekAgo;
      case "monthly":
        const monthAgo = new Date(now);
        monthAgo.setMonth(now.getMonth() - 1);
        return monthAgo;
      case "all-time":
      default:
        return null;
    }
  }
}
