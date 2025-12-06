import { Request, Response, Router } from "express";
import { LeaderboardService } from "../services/leaderboard-service";
import {
  LeaderboardEntry,
  LeaderboardRequest,
  LeaderboardResponse,
} from "../types/leaderboard";

const router = Router();
const leaderboardService = new LeaderboardService();

/**
 * GET /api/leaderboard
 * Query params:
 *   - category: "completed" | "created" | "earnings" (required)
 *   - time: "all-time" | "weekly" | "monthly" (optional, defaults to "all-time")
 *   - limit: number (optional, defaults to 10, max 1000)
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    // Validate required category parameter
    const category = req.query.category as string;
    if (!category) {
      return res.status(400).json({
        success: false,
        error: "category parameter is required",
      } as LeaderboardResponse);
    }

    // Validate category values
    const validCategories = ["completed", "created", "earnings"];
    if (!validCategories.includes(category)) {
      return res.status(400).json({
        success: false,
        error: `Invalid category. Must be one of: ${validCategories.join(
          ", "
        )}`,
      } as LeaderboardResponse);
    }

    // Validate and set time parameter
    const time = (req.query.time as string) || "all-time";
    const validTimeframes = ["all-time", "weekly", "monthly"];
    if (!validTimeframes.includes(time)) {
      return res.status(400).json({
        success: false,
        error: `Invalid time parameter. Must be one of: ${validTimeframes.join(
          ", "
        )}`,
      } as LeaderboardResponse);
    }

    // Validate and set limit parameter
    let limit = 100; // default
    if (req.query.limit) {
      const parsedLimit = parseInt(req.query.limit as string, 10);
      if (isNaN(parsedLimit) || parsedLimit < 1) {
        return res.status(400).json({
          success: false,
          error: "limit must be a positive integer",
        } as LeaderboardResponse);
      }
      limit = Math.min(parsedLimit, 1000); // cap at 1000
    }

    // Build request object
    const leaderboardRequest: LeaderboardRequest = {
      category: category as "completed" | "created" | "earnings",
      time: time as "all-time" | "weekly" | "monthly",
      limit,
    };

    // Fetch leaderboard data
    const stats = await leaderboardService.getLeaderboard(leaderboardRequest);

    // Transform to response format with rankings
    const data: LeaderboardEntry[] = stats.map((stat, index) => {
      const entry: LeaderboardEntry = {
        rank: index + 1,
        wallet: stat.wallet,
        username: stat.username,
        displayName: stat.displayName,
        avatarUrl: stat.avatarUrl,
        score: stat.count,
      };

      // Add earnings field only for earnings category
      if (category === "earnings" && stat.totalEarnings !== undefined) {
        entry.earnings = stat.totalEarnings.toString();
      }

      // Add totalPayout field for both created and completed categories
      if (
        (category === "created" || category === "completed") &&
        stat.totalPayout !== undefined
      ) {
        entry.totalPayout = stat.totalPayout.toString();
      }

      return entry;
    });

    const response: LeaderboardResponse = {
      success: true,
      data,
      category,
      timeframe: time,
    };

    res.json(response);
  } catch (error) {
    console.error("Error in /api/leaderboard:", error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Internal server error",
    } as LeaderboardResponse);
  }
});

export default router;
