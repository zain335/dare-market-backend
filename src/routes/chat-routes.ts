import express from "express";
import { prisma } from "../db/prisma-client";
import { PublicKey } from "@solana/web3.js";
import { pusherService } from "../services/pusher-service";
import { PUSHER_CHANNELS, PUSHER_EVENTS } from "../types/pusher-events";
import type { ChatMessageEvent } from "../types/pusher-events"; 
import { isUserEmbeddedWallet } from "../utils/wallet-validation-utils";
import { authenticatePrivyToken } from "../middleware/auth-middleware";

const router = express.Router();

// POST /chat  { dareMint?, sender, message }
router.post("/chat",authenticatePrivyToken, async (req, res) => {
  try {
    const { dareMint, sender, message } = req.body;
    if (!sender || !message) {
      return res
        .status(400)
        .json({ success: false, error: "sender and message required" });
    }
    if (dareMint) {
      try {
        new PublicKey(dareMint);
      } catch {
        return res
          .status(400)
          .json({ success: false, error: "Invalid dareMint" });
      }
    }
    try {
      new PublicKey(sender);
    } catch {
      return res
        .status(400)
        .json({ success: false, error: "Invalid sender address" });
    }
    const isAuthorized = isUserEmbeddedWallet(req, sender);

    if (!isAuthorized) {
      console.warn(
        `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown" } tried to access wallet ${sender}`
      );
      res.status(401).json({
        success: false,
        error: "Unauthorized wallet",
      });
    }
   

    // Create message and fetch profile in parallel for better performance
    // Profile lookup by primary key (wallet) is fast - no JOIN needed
    const [chat, profile] = await Promise.all([
      prisma.chatMessage.create({
        data: { dareMint: dareMint || null, sender, message },
      }),
      prisma.profile.findUnique({
        where: { wallet: sender },
        select: {
          username: true,
          displayName: true,
        },
      }),
    ]);

    // Send response immediately with profile (for immediate UX feedback)
    res.json({
      success: true,
      chat: {
        id: chat.id,
        dareMint: chat.dareMint,
        sender: chat.sender,
        message: chat.message,
        createdAt: chat.createdAt,
        profile: profile,
      },
    });

    // Send Pusher event asynchronously (fire and forget)
    // This prevents Pusher delays from blocking the HTTP response
    if (dareMint && pusherService.isConfigured()) {
      // Don't await - let it run in background
      pusherService.trigger(
        PUSHER_CHANNELS.dareChannel(dareMint),
        PUSHER_EVENTS.CHAT_MESSAGE,
        {
          id: chat.id.toString(),
          dareMint: chat.dareMint || null,
          sender: chat.sender,
          message: chat.message,
          createdAt: chat.createdAt.toISOString(),
          profile: profile,
        } as ChatMessageEvent
      ).catch((error) => {
        // Log error but don't fail the request
        console.error(`[Chat] ❌ Failed to send Pusher event:`, error);
      });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

// GET /chat/:mint? (if mint provided -> filter by dareMint)
// Query params: page (default 1), limit (default 50, max 100)
router.get("/chat/:mint?", async (req, res) => {
  try {
    const { mint } = req.params;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));
    const skip = (page - 1) * limit;

    if (mint) {
      try {
        new PublicKey(mint);
      } catch {
        return res.status(400).json({ success: false, error: "Invalid mint" });
      }
    }

    // Get total count for pagination info
    const totalCount = await prisma.chatMessage.count({
      where: mint ? { dareMint: mint } : undefined,
    });

    // Fetch messages: newest first (desc), then reverse to oldest first for display
    // This allows loading recent messages first, then older ones on scroll
    const chats = await prisma.chatMessage.findMany({
      where: mint ? { dareMint: mint } : undefined,
      orderBy: { createdAt: "desc" }, // Newest first for pagination
      skip,
      take: limit,
      include: {
        profile: {
          select: {
            username: true,
            displayName: true,
          },
        },
      },
    });

    // Reverse to show oldest first (for chat display)
    chats.reverse();

    const totalPages = Math.ceil(totalCount / limit);
    const hasMore = page < totalPages;

    res.json({
      success: true,
      chats,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
        hasMore,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

export default router;
