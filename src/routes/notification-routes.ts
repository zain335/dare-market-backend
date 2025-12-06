import { PublicKey } from "@solana/web3.js";
import { Request, Response, Router } from "express";
import { NotificationService } from "../services/notification-service";
import { adminAuthMiddleware } from "../middleware/admin-auth";

const router = Router();
const notificationService = new NotificationService();

/**
 * Validate wallet address format
 */
function isValidWallet(wallet: string): boolean {
  try {
    new PublicKey(wallet);
    return true;
  } catch {
    return false;
  }
}

/**
 * GET /:walletAddress
 * Get all notifications for a wallet with optional filters and pagination
 * Query params:
 *   - type: Filter by notification type (optional)
 *   - isRead: Filter by read status - true/false (optional)
 *   - page: Page number (default: 1)
 *   - limit: Items per page (default: 20, max: 100)
 */
router.get("/:walletAddress", async (req: Request, res: Response) => {
  try {
    const { walletAddress } = req.params;
    const type = req.query.type as string | undefined;
    const isReadParam = req.query.isRead as string | undefined;
    const page = req.query.page
      ? parseInt(req.query.page as string)
      : undefined;
    const limit = req.query.limit
      ? parseInt(req.query.limit as string)
      : undefined;

    // Validate wallet address
    if (!isValidWallet(walletAddress)) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address format",
      });
    }

    // Parse isRead parameter
    let isRead: boolean | undefined;
    if (isReadParam !== undefined) {
      if (isReadParam === "true") {
        isRead = true;
      } else if (isReadParam === "false") {
        isRead = false;
      } else {
        return res.status(400).json({
          success: false,
          error: "isRead must be 'true' or 'false'",
        });
      }
    }

    // Validate notification type if provided
    const validTypes = [
      "DARE_ACCEPTED",
      "SUBMISSION_APPROVED",
      "SUBMISSION_REJECTED",
      "SUBMISSION_WINNER",
      "DARE_COMPLETED",
      "DARE_FAILED",
      "DARE_WITHDRAWN",
      "GENERAL_ALERT",
    ];
    if (type && !validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        error: `Invalid notification type. Must be one of: ${validTypes.join(
          ", "
        )}`,
      });
    }

    const result = await notificationService.getNotifications(walletAddress, {
      type,
      isRead,
      page,
      limit,
    });

    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to fetch notifications",
      });
    }

    res.json({
      success: true,
      data: result.data,
      pagination: result.pagination,
    });
  } catch (err) {
    console.error("Error in GET /notifications/:walletAddress:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

/**
 * POST /
 * Create a new notification
 * Body:
 *   - wallet: string (required) - Recipient wallet address
 *   - type: string (required) - Notification type
 *   - dareMint: string (optional) - Dare mint address
 *   - remarks: string (optional) - Additional information
 */
router.post("/", adminAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const { wallet, type, dareMint, remarks } = req.body;

    // Validate required fields
    if (!wallet || typeof wallet !== "string") {
      return res.status(400).json({
        success: false,
        error: "wallet is required and must be a string",
      });
    }

    if (!type || typeof type !== "string") {
      return res.status(400).json({
        success: false,
        error: "type is required and must be a string",
      });
    }

    // Validate wallet address format
    if (!isValidWallet(wallet)) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address format",
      });
    }

    // Validate notification type
    const validTypes = [
      "DARE_ACCEPTED",
      "SUBMISSION_APPROVED",
      "SUBMISSION_REJECTED",
      "SUBMISSION_WINNER",
      "DARE_COMPLETED",
      "DARE_FAILED",
      "DARE_WITHDRAWN",
      "GENERAL_ALERT",
    ];
    if (!validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        error: `Invalid notification type. Must be one of: ${validTypes.join(
          ", "
        )}`,
      });
    }

    // Validate dareMint if provided
    if (dareMint && typeof dareMint === "string" && !isValidWallet(dareMint)) {
      return res.status(400).json({
        success: false,
        error: "Invalid dareMint address format",
      });
    }

    // Validate remarks if provided
    if (remarks && typeof remarks !== "string") {
      return res.status(400).json({
        success: false,
        error: "remarks must be a string if provided",
      });
    }

    // Create notification
    const result = await notificationService.createNotification({
      wallet,
      type,
      dareMint: dareMint || null,
      remarks: remarks || null,
    });

    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to create notification",
      });
    }

    res.status(201).json({
      success: true,
      data: result.notification,
    });
  } catch (err) {
    console.error("Error in POST /notifications:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

/**
 * PUT /:notificationId
 * Update notification read status
 * Body:
 *   - isRead: boolean (true or false)
 */
router.put("/:notificationId", async (req: Request, res: Response) => {
  try {
    const { notificationId } = req.params;
    const { isRead } = req.body;

    // Validate notificationId
    if (!notificationId || typeof notificationId !== "string") {
      return res.status(400).json({
        success: false,
        error: "notificationId is required",
      });
    }

    // Validate isRead
    if (isRead === undefined || typeof isRead !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "isRead is required and must be a boolean (true or false)",
      });
    }

    // Update notification
    const result = await notificationService.updateReadStatus(
      notificationId,
      isRead
    );

    if (!result.success) {
      // Check if notification not found
      if (result.error?.includes("Record to update does not exist")) {
        return res.status(404).json({
          success: false,
          error: "Notification not found",
        });
      }

      return res.status(500).json({
        success: false,
        error: result.error || "Failed to update notification",
      });
    }

    res.json({
      success: true,
      data: result.notification,
    });
  } catch (err) {
    console.error("Error in PUT /notifications/:notificationId:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

/**
 * PUT /:wallet/read-all
 * Mark all notifications as read for a wallet
 * No body required - marks all unread notifications for the wallet as read
 */
router.put("/:wallet/read-all", async (req: Request, res: Response) => {
  try {
    const { wallet } = req.params;

    // Validate wallet address
    if (!isValidWallet(wallet)) {
      return res.status(400).json({
        success: false,
        error: "Invalid wallet address format",
      });
    }

    // Mark all notifications as read
    const result = await notificationService.markAllAsRead(wallet);

    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to mark all notifications as read",
      });
    }

    res.json({
      success: true,
      data: {
        count: result.count || 0,
        message: `Marked ${result.count || 0} notification${
          result.count === 1 ? "" : "s"
        } as read`,
      },
    });
  } catch (err) {
    console.error("Error in PUT /notifications/:wallet/read-all:", err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

export default router;
