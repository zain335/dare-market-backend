import { Router, Request, Response } from "express";
import { LiveStreamService } from "../services/live-stream-service";
import { prisma } from "../db/prisma-client";
import crypto from "crypto";
import { pusherService } from "../services/pusher-service";
import { PUSHER_CHANNELS, PUSHER_EVENTS } from "../types/pusher-events";
import type {
  StreamStartedEvent,
  StreamEndedEvent,
  StreamStatusChangeEvent,
  StreamAssetReadyEvent,
  DareUpdateEvent,
} from "../types/pusher-events";
import { checkDareEligibility } from "../services/dare-eligibility-service";

/**
 * Helper function to send unified dare updates via Pusher
 * Uses single event name with type field for easier frontend handling
 */
async function sendDareUpdate(
  dareMint: string,
  event: DareUpdateEvent
): Promise<void> {
  try {
    const channelName = PUSHER_CHANNELS.dareChannel(dareMint);
    const eventName = PUSHER_EVENTS.DARE_UPDATE;

    console.log(`[Pusher] Triggering event:`, {
      channel: channelName,
      event: eventName,
      type: event.type,
      dareMint,
      fullEventData: event.data, // Log full event data to verify playerWallet is included
      dataPreview: JSON.stringify(event.data).slice(0, 100),
    });

    await pusherService.trigger(channelName, eventName, event);

    console.log(
      `[Pusher] ✅ Successfully sent ${event.type} for dare ${dareMint}`
    );
  } catch (error) {
    console.error(
      `[Pusher] ❌ Failed to send ${event.type} for dare ${dareMint}:`,
      error
    );
  }
}

/**
 * Helper function to calculate and update total VOD duration for a stream
 * Sums up all durations from StreamRecording table for the given muxId
 * Updates the existing assetDuration field with the total
 */
async function updateTotalVodDuration(muxId: string): Promise<void> {
  try {
    // Sum all durations from StreamRecording for this stream
    const recordings = await prisma.streamRecording.findMany({
      where: {
        muxLiveStreamId: muxId,
      },
      select: {
        duration: true,
      },
    });

    // Calculate total duration (sum of all non-null durations)
    const totalDuration = recordings.reduce((sum, recording) => {
      return sum + (recording.duration || 0);
    }, 0);

    // Update the LiveStream row with total duration in the existing assetDuration field
    await prisma.liveStream.updateMany({
      where: {
        muxId: muxId,
      },
      data: {
        assetDuration: totalDuration > 0 ? totalDuration : null,
      },
    });

    console.log(`[VOD Duration] Updated assetDuration with total VOD duration for stream ${muxId}: ${totalDuration} seconds (${recordings.length} VODs)`);
  } catch (error) {
    console.error(`[VOD Duration] Failed to update total VOD duration for stream ${muxId}:`, error);
    // Don't throw - this is a non-critical update
  }
}

const router = Router();

// Lazy singleton – expensive Mux SDK initialisation once
let svc: LiveStreamService;
const getService = () => {
  if (!svc) svc = new LiveStreamService();
  return svc;
};

/**
 * POST /bootstrap
 * Creates a new Mux live-stream and returns the identifiers needed by the
 * front-end before the dare is pinned to IPFS.
 */
router.post("/bootstrap", async (_req: Request, res: Response) => {
  try {
    const data = await getService().createWebInput();
    res.json({
      success: true,
      muxId: data.muxId,
      playbackId: data.playbackId,
      streamKey: data.streamKey,
      wsUrl: data.wsUrl,
      hlsUrl: data.hlsUrl,
    });
  } catch (err) {
    console.error("Mux bootstrap error", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * POST /mux/create-upload
 * Creates a Mux direct upload URL for pre-recorded video uploads
 * Body params: { corsOrigin?: string } (optional, defaults to localhost)
 * Returns: { url: string, id: string }
 */
router.post("/mux/create-upload", async (req: Request, res: Response) => {
  try {
    const corsOrigin = req.body.corsOrigin || "http://localhost:5173";

    console.log(
      "[createUpload] Creating upload URL with CORS origin:",
      corsOrigin
    );

    const data = await getService().createUpload(corsOrigin);

    res.json({
      success: true,
      url: data.url,
      id: data.id,
    });
  } catch (err) {
    console.error("Mux create-upload error", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * POST /uploadStream
 * Creates a LiveStream record for a video upload submission
 * Body params: dareMint, playerWallet, uploadId
 * Returns: { success: true, muxId, playbackId, uploadId }
 */
router.post("/uploadStream", async (req: Request, res: Response) => {
  try {
    const { dareMint, playerWallet, uploadId } = req.body;

    if (!dareMint) {
      return res.status(400).json({
        success: false,
        error: "dareMint is required",
      });
    }

    if (!playerWallet) {
      return res.status(400).json({
        success: false,
        error: "playerWallet is required",
      });
    }

    if (!uploadId) {
      return res.status(400).json({
        success: false,
        error: "uploadId is required",
      });
    }

    console.log("[uploadStream] Creating upload stream record:", {
      dareMint,
      playerWallet,
      uploadId,
    });

    // Check eligibility before allowing upload stream creation
    const eligibilityCheck = await checkDareEligibility(dareMint, playerWallet);
    if (!eligibilityCheck.eligible) {
      return res.status(403).json({
        success: false,
        error:
          eligibilityCheck.error || "You are not eligible to attempt this dare",
      });
    }

    const data = await getService().createUploadStream(
      dareMint,
      playerWallet,
      uploadId
    );

    res.json({
      success: true,
      muxId: data.muxId,
      playbackId: data.playbackId,
      uploadId: data.uploadId,
    });
  } catch (err) {
    console.error("[uploadStream] Error creating upload stream:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * POST /reset/:muxId
 * Rotates the stream key for the given live-stream when a new participant is
 * about to broadcast. The public playback URL stays unchanged.
 */
router.post("/reset/:muxId", async (req: Request, res: Response) => {
  try {
    const muxId = req.params.muxId;
    if (!muxId) return res.status(400).json({ error: "muxId required" });
    const newKey = await getService().resetStreamKey(muxId);
    res.json({ success: true, streamKey: newKey });
  } catch (err) {
    console.error("Mux reset error", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * POST /broadcastStream
 * Creates a new broadcast stream with Mux Live Stream (auto-recording enabled)
 * and returns the stream identifiers for broadcasting.
 * Body params: dareMint, playerWallet, streamType
 */
router.post("/broadcastStream", async (req: Request, res: Response) => {
  const MAX_RETRIES = 3;
  let lastError: Error | null = null;

  // Retry loop to handle race conditions with concurrent stream creation
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const { dareMint, playerWallet, streamType = "internal" } = req.body;

      if (!dareMint) {
        return res.status(400).json({
          success: false,
          error: "dareMint is required",
        });
      }

      if (!playerWallet) {
        return res.status(400).json({
          success: false,
          error: "playerWallet is required",
        });
      }

      // Validate streamType
      if (streamType !== "internal" && streamType !== "external") {
        return res.status(400).json({
          success: false,
          error: 'streamType must be "internal" or "external"',
        });
      }

      console.log(
        `[broadcastStream] Attempt ${
          attempt + 1
        }/${MAX_RETRIES} for player ${playerWallet} on dare ${dareMint}, streamType: ${streamType}`
      );

      // Check eligibility before allowing stream creation
      const eligibilityCheck = await checkDareEligibility(
        dareMint,
        playerWallet
      );
      if (!eligibilityCheck.eligible) {
        return res.status(403).json({
          success: false,
          error:
            eligibilityCheck.error ||
            "You are not eligible to attempt this dare",
        });
      }

      // // Check if this player already has a stream for this dare
      // const existingPlayerStream = await prisma.liveStream.findFirst({
      //     where: {
      //         dareMint,
      //         playerWallet
      //     }
      // });

      // if (existingPlayerStream) {
      //     console.log('[broadcastStream] Player already has a stream:', {
      //         muxId: existingPlayerStream.muxId,
      //         playerWallet: existingPlayerStream.playerWallet,
      //         active: existingPlayerStream.active,
      //         streamType: existingPlayerStream.streamType
      //     });

      //     return res.json({
      //         success: true,
      //         playerWallet: existingPlayerStream.playerWallet,
      //         streamType: existingPlayerStream.streamType, // Return existing stream type
      //         mux: {
      //             id: existingPlayerStream.muxId,
      //             playbackId: existingPlayerStream.playbackId,
      //             streamKey: existingPlayerStream.streamKey
      //         },
      //         livepeer: {
      //             streamKey: existingPlayerStream.streamKey
      //         }
      //     });
      // }

      // Create stream with the slot assigned by blockchain
      console.log(
        `[broadcastStream] Creating new stream for player ${playerWallet} `
      );
      const data = await getService().createBroadcastStream(
        dareMint,
        playerWallet,
        streamType
      );

      // Send real-time update to frontend via Pusher
      const streamEvent: StreamStartedEvent = {
        dareMint,
        muxId: data.muxId,
        playbackId: data.playbackId,
        playbackUrl: data.playbackUrl,
        playerWallet,
        timestamp: Date.now(),
      };

      console.log(`[broadcastStream] Sending stream-started Pusher event:`, {
        dare: dareMint,
        player: playerWallet,
        muxId: data.muxId,
      });

      // Send unified dare-update event
      await sendDareUpdate(dareMint, {
        type: "stream-started",
        data: streamEvent,
      });

      console.log(`[broadcastStream] Stream-started event sent successfully`);

      return res.json({
        success: true,
        streamType: data.streamType, // Return stream type so frontend knows which method was used
        mux: {
          id: data.muxId,
          playbackId: data.playbackId,
          streamKey: data.streamKey,
          playbackUrl: data.playbackUrl,
        },
        livepeer: {
          id: data.livepeerId,
          streamKey: data.livepeerStreamKey,
        },
      });
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      // If it's an eligibility error (user already in submitters), return 403
      if (
        lastError.message.includes("not eligible") ||
        lastError.message.includes("already accepted")
      ) {
        console.log("[broadcastStream] User not eligible, not retrying");
        return res.status(403).json({
          success: false,
          error: lastError.message,
        });
      }

      // If it's a "all slots filled" error, don't retry
      if (lastError.message.includes("All 3 player slots are filled")) {
        console.log("[broadcastStream] All slots filled, not retrying");
        return res.status(409).json({
          success: false,
          error: lastError.message,
        });
      }

      // If it's a unique constraint violation (race condition), retry
      const isUniqueViolation =
        lastError.message.includes("Unique constraint") ||
        lastError.message.includes("unique constraint") ||
        lastError.message.includes("duplicate key");

      if (isUniqueViolation && attempt < MAX_RETRIES - 1) {
        console.warn(
          `[broadcastStream] Unique constraint violation on attempt ${
            attempt + 1
          }, retrying...`,
          lastError.message
        );
        // Add a small delay before retrying to reduce collision probability
        await new Promise((resolve) =>
          setTimeout(resolve, 100 * (attempt + 1))
        );
        continue;
      }

      // For other errors or if we've exhausted retries, return error
      console.error(
        "[broadcastStream] Error creating broadcast stream:",
        lastError
      );
      return res.status(500).json({
        success: false,
        error: lastError.message,
        attempt: attempt + 1,
      });
    }
  }

  // If we get here, all retries failed
  return res.status(500).json({
    success: false,
    error:
      lastError?.message || "Failed to create stream after multiple attempts",
  });
});

/**
 * GET /streams/user/:wallet
 * Fetches all streams for a specific user wallet with pagination
 * Returns all streams (both rejected and not rejected) - simple list
 * Query params: ?page=1&limit=20
 */
router.get("/streams/user/:wallet", async (req: Request, res: Response) => {
  try {
    const { wallet } = req.params;
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);

    if (!wallet) {
      return res.status(400).json({
        success: false,
        error: "wallet is required",
      });
    }

    const skip = (page - 1) * limit;

    // Fetch all streams for this wallet (both rejected and not rejected)
    const whereClause: any = {
      playerWallet: wallet,
    };

    // Get total count
    const totalCount = await prisma.liveStream.count({ where: whereClause });

    // Fetch streams with pagination - select all fields
    const streams = await prisma.liveStream.findMany({
      where: whereClause,
      orderBy: {
        createdAt: "desc",
      },
      skip,
      take: limit,
    });

    // Format response - return all available fields
    const formattedStreams = streams.map((stream) => ({
      id: stream.id.toString(), // Convert BigInt to string
        muxId: stream.muxId,
        playbackId: stream.playbackId,
        playerWallet: stream.playerWallet,
        dareMint: stream.dareMint,
      streamKey: stream.streamKey,
      wsUrl: stream.wsUrl,
      hlsUrl: stream.hlsUrl,
        createdAt: stream.createdAt,
        active: stream.active,
        status: stream.status,
      streamType: stream.streamType,
      isRejected: stream.isRejected,
      rejectedAt: stream.rejectedAt,
      rejectedBy: stream.rejectedBy,
      lastKeyRotated: stream.lastKeyRotated,
      // Asset fields
        assetId: stream.assetId,
        assetPlaybackId: stream.assetPlaybackId,
        assetDuration: stream.assetDuration,
        assetCreatedAt: stream.assetCreatedAt,
      // Upload fields
      uploadId: stream.uploadId,
    }));

    res.json({
      success: true,
      data: formattedStreams,
      pagination: {
        page,
        limit,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limit),
        hasMore: skip + limit < totalCount,
      },
    });
  } catch (err) {
    console.error("Error fetching user streams:", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * GET /stream/:dareMint
 * Fetches all live stream data associated with a specific dare (up to 3 streams, one per player slot)
 */
router.get("/stream/:dareMint", async (req: Request, res: Response) => {
  try {
    const { dareMint } = req.params;

    if (!dareMint) {
      return res.status(400).json({
        success: false,
        error: "dareMint is required",
      });
    }

    const streams = await prisma.liveStream.findMany({
      where: {
        dareMint,
        active: true,
      },
      orderBy: { createdAt: "asc" },
    });

    if (streams.length === 0) {
      return res.json({
        success: true,
        data: [],
        message: "No active streams found for this dare",
      });
    }

    res.json({
      success: true,
      data: streams.map((stream) => ({
        muxId: stream.muxId,
        playbackId: stream.playbackId,
        playerWallet: stream.playerWallet,
        streamKey: stream.streamKey,
        wsUrl: stream.wsUrl,
        hlsUrl: stream.hlsUrl,
        createdAt: stream.createdAt,
        active: stream.active,
        // Include asset info if recording is ready
        assetId: stream.assetId,
        assetPlaybackId: stream.assetPlaybackId,
        assetDuration: stream.assetDuration,
        assetCreatedAt: stream.assetCreatedAt,
      })),
    });
  } catch (err) {
    console.error("Error fetching stream data:", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * GET /stream/:dareMint/:playerWallet
 * Fetches live stream data for a specific player wallet in a dare
 */
router.get(
  "/stream/:dareMint/:playerWallet",
  async (req: Request, res: Response) => {
    try {
      const { dareMint, playerWallet } = req.params;

      if (!dareMint) {
        return res.status(400).json({
          success: false,
          error: "dareMint is required",
        });
      }

      if (!playerWallet) {
        return res.status(400).json({
          success: false,
          error: "playerWallet is required",
        });
      }

      const stream = await prisma.liveStream.findFirst({
        where: {
          dareMint,
          playerWallet,
          active: true,
        },
      });

      if (!stream) {
        return res.status(404).json({
          success: false,
          error: `No stream found for player ${playerWallet}`,
        });
      }

      res.json({
        success: true,
        data: {
          muxId: stream.muxId,
          playbackId: stream.playbackId,
          playerWallet: stream.playerWallet,
          streamKey: stream.streamKey,
          wsUrl: stream.wsUrl,
          hlsUrl: stream.hlsUrl,
          createdAt: stream.createdAt,
          active: stream.active,
          // Include asset info if recording is ready
          assetId: stream.assetId,
          assetPlaybackId: stream.assetPlaybackId,
          assetDuration: stream.assetDuration,
          assetCreatedAt: stream.assetCreatedAt,
        },
      });
    } catch (err) {
      console.error("Error fetching stream data:", err);
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  }
);

/**
 * POST /stream/:dareMint/:playerWallet/reset
 * Resets the stream key for a specific player wallet in a dare to allow resumption
 */
router.post(
  "/stream/:dareMint/:playerWallet/reset",
  async (req: Request, res: Response) => {
    try {
      const { dareMint, playerWallet } = req.params;

      if (!dareMint) {
        return res.status(400).json({
          success: false,
          error: "dareMint is required",
        });
      }

      if (!playerWallet) {
        return res.status(400).json({
          success: false,
          error: "playerWallet is required",
        });
      }

      console.log(
        `[Reset Stream] Attempting to reset stream for dare: ${dareMint}, wallet: ${playerWallet}`
      );

      // Find the existing stream for this dare and wallet
      const existingStream = await prisma.liveStream.findFirst({
        where: {
          dareMint,
          playerWallet,
          active: true,
        },
      });

      if (!existingStream) {
        console.warn(
          `[Reset Stream] No stream found for dare ${dareMint}, wallet ${playerWallet}`
        );
        return res.status(404).json({
          success: false,
          error: `No stream found for this dare and player. Please create a new stream.`,
        });
      }

      if (!existingStream.active) {
        console.warn(
          `[Reset Stream] Found inactive stream for dare ${dareMint}, wallet ${playerWallet}:`,
          {
            muxId: existingStream.muxId,
            active: existingStream.active,
            createdAt: existingStream.createdAt,
            lastKeyRotated: existingStream.lastKeyRotated,
          }
        );
        return res.status(404).json({
          success: false,
          error:
            "Stream is currently inactive. The stream was disabled. Please create a new stream.",
          details: {
            streamExists: true,
            streamActive: false,
            muxId: existingStream.muxId,
          },
        });
      }

      console.log(`[Reset Stream] Found active stream:`, {
        muxId: existingStream.muxId,
        playerWallet: existingStream.playerWallet,
        createdAt: existingStream.createdAt,
      });

      // Reset the stream key
      const newStreamKey = await getService().resetStreamKey(
        existingStream.muxId
      );

      console.log(
        `[Reset Stream] Successfully reset stream key for dare ${dareMint}, wallet ${playerWallet}`
      );

      res.json({
        success: true,
        data: {
          muxId: existingStream.muxId,
          playbackId: existingStream.playbackId,
          streamKey: newStreamKey,
          wsUrl: existingStream.wsUrl,
          hlsUrl: existingStream.hlsUrl,
          playerWallet: existingStream.playerWallet,
          createdAt: existingStream.createdAt,
          active: existingStream.active,
        },
      });
    } catch (err) {
      console.error("[Reset Stream] Error resetting stream key:", err);
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  }
);

/**
 * POST /closeStream
 * Closes a stream by muxId (for cleanup on failure)
 * Body: { muxId: string }
 */
router.post("/closeStream", async (req: Request, res: Response) => {
  try {
    const { muxId } = req.body;

    if (!muxId) {
      return res.status(400).json({
        success: false,
        error: "muxId is required",
      });
    }

    console.log(`[Close Stream] Closing stream with muxId: ${muxId}`);

    // Close the stream using the service
    const result = await getService().closeStream(muxId);

    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to close stream",
      });
    }

    res.json({
      success: true,
      message: "Stream closed successfully",
    });
  } catch (err) {
    console.error("[Close Stream] Error closing stream:", err);
    res.status(500).json({ success: false, error: (err as Error).message });
  }
});

/**
 * POST /stream/:dareMint/:playerWallet/stop
 * Stops/deactivates the live stream for a specific player wallet in a dare
 */
router.post(
  "/stream/:dareMint/:playerWallet/stop",
  async (req: Request, res: Response) => {
    try {
      const { dareMint, playerWallet } = req.params;

      if (!dareMint) {
        return res.status(400).json({
          success: false,
          error: "dareMint is required",
        });
      }

      if (!playerWallet) {
        return res.status(400).json({
          success: false,
          error: "playerWallet is required",
        });
      }

      console.log(
        `[Stop Stream] Attempting to stop stream for dare: ${dareMint}, wallet: ${playerWallet}`
      );

      // Find the stream to get the muxId for proper closing
      const stream = await prisma.liveStream.findFirst({
        where: {
          dareMint,
          playerWallet,
          active: true,
        },
      });

      if (!stream) {
        return res.json({
          success: true,
          message: `No stream found for player ${playerWallet}`,
        });
      }

      if (!stream.active) {
        return res.json({
          success: true,
          message: `Stream for player ${playerWallet} is already inactive`,
        });
      }

      // Close the stream using the service (which calls Mux API and updates DB)
      const result = await getService().closeStream(stream.muxId);

      if (!result.success) {
        return res.status(500).json({
          success: false,
          error: result.error || "Failed to close stream",
        });
      }

      res.json({
        success: true,
        message: `Stream for player ${playerWallet} has been stopped successfully`,
      });
    } catch (err) {
      console.error("[Stop Stream] Error stopping stream:", err);
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  }
);

/**
 * POST /stream/:dareMint/stop-all
 * Stops/deactivates all live streams for a specific dare
 */
router.post(
  "/stream/:dareMint/stop-all",
  async (req: Request, res: Response) => {
    try {
      const { dareMint } = req.params;

      if (!dareMint) {
        return res.status(400).json({
          success: false,
          error: "dareMint is required",
        });
      }

      console.log(
        `[Stop All Streams] Attempting to stop all streams for dare: ${dareMint}`
      );

      // Use the service method to close all streams for this dare
      const result = await getService().closeStreamsForDare(dareMint);

      if (!result.success) {
        return res.status(500).json({
          success: false,
          error: "Failed to close all streams",
          details: {
            closedStreams: result.closedStreams,
            errors: result.errors,
          },
        });
      }

      res.json({
        success: true,
        message: `Successfully stopped ${result.closedStreams.length} stream(s)`,
        closedStreams: result.closedStreams,
      });
    } catch (err) {
      console.error("[Stop All Streams] Error stopping streams:", err);
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  }
);

/**
 * POST /mux/webhook
 * Webhook handler for Mux events - stores recorded stream assets when ready
 *
 * This endpoint handles:
 * - video.asset.ready: When a recorded stream is fully processed and ready for playback
 * - video.live_stream.disabled: When a live stream is disabled/ended
 *
 * Configure this webhook URL in your Mux dashboard:
 * https://your-domain.com/streaming/mux/webhook
 */
router.post("/mux/webhook", async (req: Request, res: Response) => {
  try {
    // Verify webhook signature (optional but recommended for security)
    const muxSignature = req.headers["mux-signature"] as string;
    const webhookSecret = process.env.MUX_WEBHOOK_SECRET;

    if (webhookSecret && muxSignature) {
      // Verify the webhook signature
      const rawBody = JSON.stringify(req.body);
      const timestamp = muxSignature.split(",")[0].split("=")[1];
      const signature = muxSignature.split(",")[1].split("=")[1];

      const expectedSignature = crypto
        .createHmac("sha256", webhookSecret)
        .update(`${timestamp}.${rawBody}`)
        .digest("hex");

      if (signature !== expectedSignature) {
        console.warn("[Mux Webhook] Invalid signature");
        return res.status(401).json({ error: "Invalid signature" });
      }
    }

    const event = req.body;
    console.log("[Mux Webhook] Received event:", event.type);
    console.log(
      "[Mux Webhook] Event data:",
      JSON.stringify(event.data, null, 2)
    );

    // Handle different event types
    switch (event.type) {
      case "video.asset.ready":
        // Determine if this is an upload or livestream asset
        // Mux webhook structure: event.data contains asset info
        const uploadId = event.data?.upload_id || event.data?.upload?.id;
        // live_stream_id can be in event.data.live_stream_id or event.data.live_stream?.id
        const liveStreamId =
          event.data?.live_stream_id || event.data?.live_stream?.id;

        console.log("[Mux Webhook] Asset ready event details:", {
          assetId: event.data?.id,
          uploadId,
          liveStreamId,
          hasUploadId: !!uploadId,
          hasLiveStreamId: !!liveStreamId,
          eventDataKeys: Object.keys(event.data || {}),
        });

        if (uploadId) {
          // Handle upload video asset separately
          await handleUploadAssetReady(event, uploadId);
        } else if (liveStreamId) {
          // Handle live stream asset (existing flow)
          await handleLiveStreamAssetReady(event, liveStreamId);
        } else {
          console.warn(
            "[Mux Webhook] Asset ready event has neither upload_id nor live_stream_id"
          );
          console.warn(
            "[Mux Webhook] Full event data:",
            JSON.stringify(event.data, null, 2)
          );
          // Try fallback handler which might find the stream by other means
          await handleAssetReady(event); // Fallback to old handler
        }
        break;

      case "video.live_stream.disabled":
        // ONLY mark stream as inactive when explicitly disabled by Mux
        await handleStreamDisabled(event);
        break;

      // Handle other live stream status events
      // We keep the stream active but notify frontend of status changes
      case "video.live_stream.idle":
      case "video.live_stream.active":
        // case 'video.live_stream.created':
        // case 'video.live_stream.disconnected':
        // case 'video.live_stream.connected':
        // case 'video.live_stream.recording':
        await handleStreamStatusChange(event);
        break;

      default:
        console.log("[Mux Webhook] Unhandled event type:", event.type);
    }

    // Always respond with 200 to acknowledge receipt
    res.status(200).json({ received: true });
  } catch (err) {
    console.error("[Mux Webhook] Error processing webhook:", err);
    // Still return 200 to avoid Mux retrying
    res.status(200).json({ received: true, error: (err as Error).message });
  }
});

/**
 * Handle video.asset.ready event for UPLOAD videos
 * This is triggered when an uploaded video is fully processed and ready for playback
 */
async function handleUploadAssetReady(event: any, uploadId: string) {
  try {
    const assetId = event.data?.id;
    const playbackIds = event.data?.playback_ids;
    const duration = event.data?.duration;
    const createdAt = event.data?.created_at;

    if (!assetId) {
      console.warn(
        "[Mux Webhook] Missing asset ID in upload asset ready event"
      );
      return;
    }

    console.log(
      `[Mux Webhook] Upload asset ready: assetId=${assetId}, uploadId=${uploadId}`
    );

    // Get the playback ID for the asset
    const assetPlaybackId = playbackIds?.[0]?.id;

    if (!assetPlaybackId) {
      console.warn("[Mux Webhook] No playback ID for upload asset:", assetId);
      return;
    }

    // Find stream by uploadId (primary method)
    let stream = await prisma.liveStream.findUnique({
      where: { uploadId },
    });

    if (!stream) {
      // Fallback: Find by streamKey (where uploadId is stored)
      console.log(
        `[Mux Webhook] Stream not found by uploadId, trying streamKey match...`
      );
      stream = await prisma.liveStream.findFirst({
        where: {
          streamType: "upload",
          streamKey: uploadId,
        },
      });

      if (stream) {
        console.log(
          `[Mux Webhook] ✅ Found stream via streamKey: ${stream.muxId}`
        );
        // Ensure uploadId field is set
        if (!stream.uploadId) {
          await prisma.liveStream.update({
            where: { id: stream.id },
            data: { uploadId },
          });
          console.log(`[Mux Webhook] Set uploadId field: ${uploadId}`);
        }
      }
    } else {
      console.log(
        `[Mux Webhook] ✅ Found stream by uploadId: ${
          stream.muxId
        }, id: ${stream.id.toString()}`
      );
    }

    if (!stream) {
      console.error(`[Mux Webhook] ❌ No stream found for upload: ${uploadId}`);
      console.error(
        `[Mux Webhook] Asset will not be saved. Upload streams in DB:`,
        await prisma.liveStream.count({ where: { streamType: "upload" } })
      );

      // IMPORTANT: If stream doesn't exist yet, log detailed info for debugging
      // The stream should be created before upload completes, but if webhook arrives first,
      // we need to know about it
      console.error(
        `[Mux Webhook] ⚠️ TIMING ISSUE: Asset ready webhook received BEFORE stream record created!`
      );
      console.error(
        `[Mux Webhook] Upload ID: ${uploadId}, Asset ID: ${assetId}`
      );
      console.error(
        `[Mux Webhook] This means the stream record needs to be created earlier in the flow.`
      );
      console.error(
        `[Mux Webhook] Webhook will retry, but stream record should exist before upload completes.`
      );
      return;
    }

    // Update stream with asset information
    try {
      const updated = await prisma.liveStream.update({
        where: { id: stream.id },
        data: {
          assetId,
          assetPlaybackId,
          assetDuration: duration || null,
          assetCreatedAt: createdAt ? new Date(createdAt * 1000) : new Date(),
          status: "idle", // Update from 'pending' to 'idle' when asset is ready
        },
      });

      console.log(
        `[Mux Webhook] ✅ Successfully saved asset for upload stream:`,
        {
          streamMuxId: updated.muxId,
          streamId: updated.id.toString(),
          uploadId: updated.uploadId,
          assetId: updated.assetId,
          assetPlaybackId: updated.assetPlaybackId,
          assetDuration: updated.assetDuration,
          status: updated.status,
        }
      );

      // Verify the update worked
      const verifyStream = await prisma.liveStream.findUnique({
        where: { id: stream.id },
        select: { assetId: true, assetPlaybackId: true, status: true },
      });

      if (verifyStream?.assetId) {
        console.log(
          `[Mux Webhook] ✅ Verified: Asset saved correctly - assetId: ${verifyStream.assetId}`
        );
      } else {
        console.error(`[Mux Webhook] ❌ VERIFICATION FAILED: Asset not saved!`);
      }

      // Send real-time update to frontend
      if (updated.dareMint) {
        const assetEvent: StreamAssetReadyEvent = {
          dareMint: updated.dareMint,
          muxId: updated.muxId,
          assetId,
          assetPlaybackId,
          duration: duration || 0,
          playerWallet: updated.playerWallet,
          timestamp: Date.now(),
        };

        await sendDareUpdate(updated.dareMint, {
          type: "stream-asset-ready",
          data: assetEvent,
        });

        console.log(`[Mux Webhook] Sent real-time update for upload asset`);
      }

      // Store asset in streamRecording table for uploads
      // For uploads, use the stream's muxId (which is upload-${uploadId}) as muxLiveStreamId
      try {
        const playbackIds = event.data?.playback_ids || [];
        const playbackId = playbackIds.length > 0 ? playbackIds[0].id : null;
        const maxStoredFrameRate = event.data?.max_stored_frame_rate;
        const maxStoredResolution = event.data?.max_stored_resolution;
        const aspectRatio = event.data?.aspect_ratio;
        const muxCreatedAt = event.data?.created_at ? new Date(event.data.created_at * 1000) : null;
        const muxUpdatedAt = event.data?.updated_at ? new Date(event.data.updated_at * 1000) : null;

        // Get static rendition status and URL
        let staticRenditionStatus = null;
        let staticRenditionUrl = null;
        let staticRenditionFiles = null;
        
        try {
          const staticRenditions = event.data?.static_renditions;
          if (staticRenditions && staticRenditions.files) {
            const files = staticRenditions.files || [];
            const readyFiles = files.filter((file: any) => file.status === 'ready');
            const preparingFiles = files.filter((file: any) => file.status === 'preparing');
            const erroredFiles = files.filter((file: any) => file.status === 'errored');

            if (readyFiles.length > 0) {
              staticRenditionStatus = 'ready';
              // Find highest quality ready file
              let bestRendition = readyFiles[0];
              for (const file of readyFiles) {
                const fileWidth = file.width || 0;
                const fileHeight = file.height || 0;
                const bestWidth = bestRendition.width || 0;
                const bestHeight = bestRendition.height || 0;
                if (fileWidth * fileHeight > bestWidth * bestHeight) {
                  bestRendition = file;
                }
              }
              // Construct URL from playback ID and file name
              if (playbackId && bestRendition.name) {
                staticRenditionUrl = `https://stream.mux.com/${playbackId}/${bestRendition.name}`;
              }
              staticRenditionFiles = files;
            } else if (preparingFiles.length > 0) {
              staticRenditionStatus = 'preparing';
              staticRenditionFiles = files;
            } else if (erroredFiles.length > 0) {
              staticRenditionStatus = 'errored';
              staticRenditionFiles = files;
            } else {
              staticRenditionStatus = 'unknown';
              staticRenditionFiles = files;
            }
          } else {
            staticRenditionStatus = 'not_configured';
          }
        } catch (staticRenditionError) {
          console.warn(`[Mux Webhook] Error processing static renditions:`, staticRenditionError);
        }

        // Upsert: update if muxAssetId exists, otherwise insert
        await (prisma.streamRecording.upsert as any)({
          where: {
            muxAssetId: assetId
          },
          update: {
            playbackId: playbackId,
            status: event.data?.status,
            duration: duration || null,
            maxStoredFrameRate: maxStoredFrameRate || null,
            maxStoredResolution: maxStoredResolution || null,
            aspectRatio: aspectRatio || null,
            muxCreatedAt: muxCreatedAt,
            muxUpdatedAt: muxUpdatedAt,
            assetData: event.data as any, // Update full asset data
            staticRenditionStatus: staticRenditionStatus as any,
            staticRenditionUrl: staticRenditionUrl as any,
            staticRenditionFiles: staticRenditionFiles as any
          },
          create: {
            muxLiveStreamId: updated.muxId, // Use stream's muxId (upload-${uploadId})
            muxAssetId: assetId,
            playbackId: playbackId,
            status: event.data?.status,
            duration: duration || null,
            maxStoredFrameRate: maxStoredFrameRate || null,
            maxStoredResolution: maxStoredResolution || null,
            aspectRatio: aspectRatio || null,
            muxCreatedAt: muxCreatedAt,
            muxUpdatedAt: muxUpdatedAt,
            assetData: event.data as any, // Store full asset data for future reference
            staticRenditionStatus: staticRenditionStatus as any,
            staticRenditionUrl: staticRenditionUrl as any,
            staticRenditionFiles: staticRenditionFiles as any
          }
        });

        console.log(`[Mux Webhook] ✅ Stored upload asset in streamRecording table: assetId=${assetId}, muxLiveStreamId=${updated.muxId}, staticRenditionStatus=${staticRenditionStatus}`);
      } catch (recordingError) {
        console.error(`[Mux Webhook] ❌ Failed to store upload asset in streamRecording:`, recordingError);
        // Don't throw - asset is already saved in LiveStream, this is just for VOD tracking
      }
    } catch (updateError: any) {
      console.error(
        `[Mux Webhook] ❌ Failed to update upload stream with asset:`,
        {
          error: updateError.message,
          code: updateError.code,
          stack: updateError.stack,
          streamId: stream.id.toString(),
          uploadId,
          assetId,
        }
      );
      throw updateError;
    }
  } catch (err) {
    console.error("[Mux Webhook] Error handling upload asset ready:", err);
    throw err;
  }
}

/**
 * Handle video.asset.ready event for LIVE STREAM recordings
 * This is triggered when a recorded live stream is fully processed and ready for playback
 */
async function handleLiveStreamAssetReady(event: any, liveStreamId: string) {
  try {
    const assetId = event.data?.id;
    const playbackIds = event.data?.playback_ids;
    const duration = event.data?.duration;
    const createdAt = event.data?.created_at;

    if (!assetId) {
            console.warn('[Mux Webhook] Missing asset ID in live stream asset ready event');
      return;
    }

        console.log(`[Mux Webhook] Live stream asset ready: assetId=${assetId}, liveStreamId=${liveStreamId}`);

    // Get the playback ID for the asset
    const assetPlaybackId = playbackIds?.[0]?.id;

    if (!assetPlaybackId) {
            console.warn('[Mux Webhook] No playback ID for live stream asset:', assetId);
      return;
    }

    // Find streams with this muxId first (to check their status)
    const existingStreams = await prisma.liveStream.findMany({
            where: { muxId: liveStreamId }
    });

    if (existingStreams.length === 0) {
            console.warn(`[Mux Webhook] ⚠️ No live stream found for muxId: ${liveStreamId}`);
      return;
    }

        console.log(`[Mux Webhook] Found ${existingStreams.length} stream(s) for muxId ${liveStreamId}:`, {
            streams: existingStreams.map(s => ({
          id: s.id.toString(),
          playerWallet: s.playerWallet?.slice(0, 8),
          active: s.active,
          dareMint: s.dareMint?.slice(0, 8),
                hasAsset: !!(s.assetId && s.assetPlaybackId)
            }))
        });

    // Update all streams with this muxId (live streams) - regardless of active status
    // This ensures submitted streams (active=false) also get asset information
    const updated = await prisma.liveStream.updateMany({
      where: {
        muxId: liveStreamId,
        // Don't filter by active status - update even if inactive (submitted)
      },
      data: {
        assetId,
        assetPlaybackId,
        assetDuration: duration || null,
                assetCreatedAt: createdAt ? new Date(createdAt * 1000) : new Date()
            }
    });

    if (updated.count > 0) {
            console.log(`[Mux Webhook] ✅ Updated ${updated.count} live stream(s) with asset:`, {
          liveStreamId,
          assetId,
          assetPlaybackId,
          duration: duration || null,
                updatedStreams: existingStreams.map(s => ({
            id: s.id.toString(),
            playerWallet: s.playerWallet?.slice(0, 8),
            active: s.active,
                    dareMint: s.dareMint?.slice(0, 8)
                }))
            });

            // Get static rendition status and URL
            let staticRenditionStatus = null;
            let staticRenditionUrl = null;
            let staticRenditionFiles = null;
            
            try {
                const staticRenditions = event.data?.static_renditions;
                if (staticRenditions && staticRenditions.files) {
                    const files = staticRenditions.files || [];
                    const readyFiles = files.filter((file: any) => file.status === 'ready');
                    const preparingFiles = files.filter((file: any) => file.status === 'preparing');
                    const erroredFiles = files.filter((file: any) => file.status === 'errored');

                    if (readyFiles.length > 0) {
                        staticRenditionStatus = 'ready';
                        // Find highest quality ready file
                        let bestRendition = readyFiles[0];
                        for (const file of readyFiles) {
                            const fileWidth = file.width || 0;
                            const fileHeight = file.height || 0;
                            const bestWidth = bestRendition.width || 0;
                            const bestHeight = bestRendition.height || 0;
                            if (fileWidth * fileHeight > bestWidth * bestHeight) {
                                bestRendition = file;
                            }
                        }
                        // Construct URL from playback ID and file name
                        if (assetPlaybackId && bestRendition.name) {
                            staticRenditionUrl = `https://stream.mux.com/${assetPlaybackId}/${bestRendition.name}`;
                        }
                        staticRenditionFiles = files;
                    } else if (preparingFiles.length > 0) {
                        staticRenditionStatus = 'preparing';
                        staticRenditionFiles = files;
                    } else if (erroredFiles.length > 0) {
                        staticRenditionStatus = 'errored';
                        staticRenditionFiles = files;
                    } else {
                        staticRenditionStatus = 'unknown';
                        staticRenditionFiles = files;
                    }
                } else {
                    staticRenditionStatus = 'not_configured';
                }
            } catch (staticRenditionError) {
                console.warn(`[Mux Webhook] Error processing static renditions:`, staticRenditionError);
            }

            // Check if any stream is disabled (active: false)
            // If disabled, also store this asset in streamRecording table
            // This handles the case where asset becomes ready AFTER stream was disabled
            const hasDisabledStream = existingStreams.some(s => !s.active);
            
            if (hasDisabledStream) {
                try {
                    console.log(`[Mux Webhook] Stream is disabled, storing asset in streamRecording table...`);
                    
                    const maxStoredFrameRate = event.data?.max_stored_frame_rate;
                    const maxStoredResolution = event.data?.max_stored_resolution;
                    const aspectRatio = event.data?.aspect_ratio;
                    const muxCreatedAt = event.data?.created_at ? new Date(event.data.created_at * 1000) : null;
                    const muxUpdatedAt = event.data?.updated_at ? new Date(event.data.updated_at * 1000) : null;

                    // Upsert: update if muxAssetId exists, otherwise insert
                    await (prisma.streamRecording.upsert as any)({
                        where: {
                            muxAssetId: assetId
                        },
                        update: {
                            playbackId: assetPlaybackId,
                            status: event.data?.status,
                            duration: duration || null,
                            maxStoredFrameRate: maxStoredFrameRate || null,
                            maxStoredResolution: maxStoredResolution || null,
                            aspectRatio: aspectRatio || null,
                            muxCreatedAt: muxCreatedAt,
                            muxUpdatedAt: muxUpdatedAt,
                            assetData: event.data as any, // Update full asset data
                            staticRenditionStatus: staticRenditionStatus as any,
                            staticRenditionUrl: staticRenditionUrl as any,
                            staticRenditionFiles: staticRenditionFiles as any
                        },
                        create: {
                            muxLiveStreamId: liveStreamId,
                            muxAssetId: assetId,
                            playbackId: assetPlaybackId,
                            status: event.data?.status,
                            duration: duration || null,
                            maxStoredFrameRate: maxStoredFrameRate || null,
                            maxStoredResolution: maxStoredResolution || null,
                            aspectRatio: aspectRatio || null,
                            muxCreatedAt: muxCreatedAt,
                            muxUpdatedAt: muxUpdatedAt,
                            assetData: event.data as any, // Store full asset data for future reference
                            staticRenditionStatus: staticRenditionStatus as any,
                            staticRenditionUrl: staticRenditionUrl as any,
                            staticRenditionFiles: staticRenditionFiles as any
                        }
                    });

                    console.log(`[Mux Webhook] ✅ Stored asset in streamRecording table (stream was disabled): assetId=${assetId}, muxLiveStreamId=${liveStreamId}, staticRenditionStatus=${staticRenditionStatus}`);
                } catch (recordingError) {
                    console.error(`[Mux Webhook] ❌ Failed to store asset in streamRecording (disabled stream):`, recordingError);
                    // Don't throw - asset is already saved in LiveStream, this is just for VOD tracking
                }
            }

      // Get the updated stream(s) for real-time updates
      const streams = await prisma.liveStream.findMany({
                where: { muxId: liveStreamId }
      });

      // Send real-time updates for each stream
      for (const stream of streams) {
        if (stream.dareMint) {
          const assetEvent: StreamAssetReadyEvent = {
            dareMint: stream.dareMint,
            muxId: stream.muxId,
            assetId,
            assetPlaybackId,
            duration: duration || 0,
            playerWallet: stream.playerWallet,
                        timestamp: Date.now()
          };

          await sendDareUpdate(stream.dareMint, {
                        type: 'stream-asset-ready',
                        data: assetEvent
          });
        }
      }
    } else {
            console.warn(`[Mux Webhook] ⚠️ No live stream found for muxId: ${liveStreamId}`);
    }
  } catch (err) {
        console.error('[Mux Webhook] Error handling live stream asset ready:', err);
    throw err;
  }
}

/**
 * Handle video.asset.ready event (legacy - fallback)
 * This is the old handler kept for backwards compatibility
 * @deprecated Use handleUploadAssetReady or handleLiveStreamAssetReady instead
 */
async function handleAssetReady(event: any) {
  try {
    const assetId = event.data?.id;
    const playbackIds = event.data?.playback_ids;
    const duration = event.data?.duration;
    const createdAt = event.data?.created_at;
    const liveStreamId = event.data?.live_stream_id;
    // Mux webhook can have upload_id in different places - check both
    const uploadId = event.data?.upload_id || event.data?.upload?.id;

    if (!assetId) {
      console.warn("[Mux Webhook] Missing asset ID in asset ready event");
      console.warn(
        "[Mux Webhook] Full event data:",
        JSON.stringify(event.data, null, 2)
      );
      return;
    }

    console.log(
      `[Mux Webhook] Asset ready: ${assetId}, uploadId: ${uploadId}, liveStreamId: ${liveStreamId}`
    );
    console.log(
      `[Mux Webhook] Full event data keys:`,
      Object.keys(event.data || {})
    );

    // Get the playback ID for the asset
    const assetPlaybackId = playbackIds?.[0]?.id;

    if (!assetPlaybackId) {
      console.warn("[Mux Webhook] No playback ID for asset:", assetId);
      console.warn(
        "[Mux Webhook] playback_ids:",
        JSON.stringify(playbackIds, null, 2)
      );
      return;
    }

    let stream = null;

    // Handle upload-based assets (upload_id present)
    if (uploadId) {
      console.log(
        `[Mux Webhook] Handling uploaded video asset for upload: ${uploadId}`
      );

      // Try to find stream by uploadId (exact match)
      stream = await prisma.liveStream.findUnique({
        where: { uploadId },
      });

      if (!stream) {
        // Fallback 1: Try to find by streamType='upload' and streamKey match
        // (uploadId is stored in streamKey field for uploads)
        console.log(
          `[Mux Webhook] Stream not found by uploadId, trying fallback search by streamKey...`
        );
        stream = await prisma.liveStream.findFirst({
          where: {
            streamType: "upload",
            streamKey: uploadId,
          },
        });

        if (stream) {
          console.log(
            `[Mux Webhook] ✅ Found stream via fallback (streamKey match): ${
              stream.muxId
            }, id: ${stream.id.toString()}`
          );
          // Update the uploadId field if it was missing
          if (!stream.uploadId) {
            await prisma.liveStream.update({
              where: { id: stream.id },
              data: { uploadId },
            });
            console.log(
              `[Mux Webhook] Updated stream with uploadId: ${uploadId}`
            );
          }
        } else {
          // Fallback 2: Search more broadly - any upload stream
          console.log(
            `[Mux Webhook] Stream not found by streamKey, searching all upload streams...`
          );
          const allUploadStreams = await prisma.liveStream.findMany({
            where: { streamType: "upload" },
          });

          console.log(
            `[Mux Webhook] Found ${allUploadStreams.length} upload stream(s) in DB`
          );

          // Try to find by partial match in streamKey or uploadId
          const matchedStream = allUploadStreams.find(
            (s) =>
              s.uploadId === uploadId ||
              s.streamKey === uploadId ||
              s.streamKey?.includes(uploadId) ||
              s.uploadId?.includes(uploadId)
          );

          if (matchedStream) {
            stream = matchedStream;
            console.log(
              `[Mux Webhook] ✅ Found stream via partial match: ${stream.muxId}`
            );
            // Ensure uploadId is set
            if (!stream.uploadId || stream.uploadId !== uploadId) {
              await prisma.liveStream.update({
                where: { id: stream.id },
                data: { uploadId },
              });
              console.log(
                `[Mux Webhook] Updated stream uploadId to: ${uploadId}`
              );
            }
          }
        }
      } else {
        console.log(
          `[Mux Webhook] ✅ Found stream by uploadId: ${
            stream.muxId
          }, id: ${stream.id.toString()}`
        );
      }

      if (stream) {
        try {
          const updated = await prisma.liveStream.update({
            where: { id: stream.id }, // Use id instead of uploadId for more reliable updates
            data: {
              assetId,
              assetPlaybackId,
              assetDuration: duration,
              assetCreatedAt: createdAt
                ? new Date(createdAt * 1000)
                : new Date(),
              status: "idle", // Update status from 'pending' to 'idle' when asset is ready
            },
          });
          console.log(
            `[Mux Webhook] ✅ Successfully updated stream ${stream.muxId} with asset from upload ${uploadId}`,
            {
              assetId,
              assetPlaybackId,
              assetDuration: duration,
              previousStatus: stream.status,
              newStatus: "idle",
              streamId: stream.id.toString(), // Convert BigInt to string
            }
          );
          stream = updated;
        } catch (updateError: any) {
          console.error(
            `[Mux Webhook] ❌ Failed to update stream ${stream.muxId}:`,
            updateError
          );
          console.error(`[Mux Webhook] Update error details:`, {
            error: updateError.message,
            code: updateError.code,
            streamId: stream.id.toString(), // Convert BigInt to string
            uploadId,
            assetId,
          });
          throw updateError; // Re-throw to be caught by outer try-catch
        }
      } else {
        console.warn(
          `[Mux Webhook] ⚠️ No stream found for upload_id: ${uploadId}`
        );
        console.warn(
          `[Mux Webhook] Searched by: uploadId=${uploadId}, streamKey=${uploadId}`
        );

        // Log all upload streams for debugging (convert BigInt to string for serialization)
        const allUploadStreams = await prisma.liveStream.findMany({
          where: { streamType: "upload" },
          select: {
            id: true,
            muxId: true,
            uploadId: true,
            streamKey: true,
            dareMint: true,
            playerWallet: true,
          },
        });
        // Convert BigInt to string for JSON serialization
        const serializableStreams = allUploadStreams.map((stream) => ({
          ...stream,
          id: stream.id.toString(), // Convert BigInt to string
        }));
        console.warn(
          `[Mux Webhook] All upload streams in DB:`,
          JSON.stringify(serializableStreams, null, 2)
        );
      }
    }
    // Handle live stream-based assets (live_stream_id present)
    else if (liveStreamId) {
      const updated = await prisma.liveStream.updateMany({
        where: { muxId: liveStreamId },
        data: {
          assetId,
          assetPlaybackId,
          assetDuration: duration,
          assetCreatedAt: createdAt ? new Date(createdAt * 1000) : new Date(),
        },
      });

      if (updated.count > 0) {
        console.log(
          `[Mux Webhook] Updated stream ${liveStreamId} with asset ${assetId}`
        );
        stream = await prisma.liveStream.findFirst({
          where: { muxId: liveStreamId },
        });
      } else {
        console.warn(
          `[Mux Webhook] No stream found for live_stream_id: ${liveStreamId}`
        );
      }
    } else {
      console.warn(
        "[Mux Webhook] No upload_id or live_stream_id found in asset ready event"
      );
      return;
    }

    // Send real-time update to frontend if we found the stream
    if (stream && stream.dareMint) {
      const assetEvent: StreamAssetReadyEvent = {
        dareMint: stream.dareMint,
        muxId: stream.muxId,
        assetId,
        assetPlaybackId,
        duration: duration || 0,
        playerWallet: stream.playerWallet,
        timestamp: Date.now(),
      };

      await sendDareUpdate(stream.dareMint, {
        type: "stream-asset-ready",
        data: assetEvent,
      });
    }
  } catch (err) {
    console.error("[Mux Webhook] Error handling asset ready:", err);
  }
}

/**
 * Handle video.live_stream.disabled event
 * This is triggered ONLY when a live stream is explicitly disabled/ended by Mux
 *
 * IMPORTANT: We ONLY mark the stream as inactive (active=false) when receiving this event.
 * Other status events like idle, disconnected, etc. are IGNORED to keep the stream active.
 * This allows broadcasters to resume streaming without creating a new stream.
 *
 * Stream lifecycle:
 * - active=true: Stream is live and can accept connections (even if currently idle/disconnected)
 * - active=false: Stream is disabled and cannot be resumed (must create new stream)
 */
async function handleStreamDisabled(event: any) {
  try {
    const liveStreamId = event.data?.id;

    if (!liveStreamId) {
            console.warn('[Mux Webhook] No live_stream_id in disabled event');
      return;
    }

        console.log(`[Mux Webhook] Stream DISABLED by Mux: ${liveStreamId} - marking as inactive`);

    // Get stream info before updating
    const stream = await prisma.liveStream.findFirst({
            where: { muxId: liveStreamId }
    });

        // Update the stream to inactive and set status to disabled - this is the ONLY place webhooks mark streams inactive
    const updated = await prisma.liveStream.updateMany({
      where: {
                muxId: liveStreamId
      },
      data: {
        active: false,
                status: "disabled"
            }
    });

    if (updated.count > 0) {
            console.log(`[Mux Webhook] Successfully marked stream ${liveStreamId} as inactive (cannot be resumed)`);

            // Fetch all assets for this stream and store them
            try {
                console.log(`[Mux Webhook] Fetching assets for disabled stream: ${liveStreamId}`);
                const service = getService();
                const assets = await service.fetchAssetsByLiveStreamId(liveStreamId);

                if (assets && assets.length > 0) {
                    console.log(`[Mux Webhook] Found ${assets.length} asset(s) for stream ${liveStreamId}, storing in streamRecording table...`);

                    // Process all assets in parallel using Promise.all
                    const upsertPromises = assets.map(async (asset) => {
                        try {
                            const assetId = asset.id;
                            const playbackIds = asset.playback_ids || [];
                            const playbackId = playbackIds.length > 0 ? playbackIds[0].id : null;
                            const status = asset.status;
                            const duration = asset.duration;
                            const maxStoredFrameRate = asset.max_stored_frame_rate;
                            const maxStoredResolution = asset.max_stored_resolution;
                            const aspectRatio = asset.aspect_ratio;
                            const muxCreatedAt = asset.created_at ? new Date(asset.created_at * 1000) : null;
                            const muxUpdatedAt = asset.updated_at ? new Date(asset.updated_at * 1000) : null;

                            // Get static rendition status and URL
                            let staticRenditionStatus = null;
                            let staticRenditionUrl = null;
                            let staticRenditionFiles = null;
                            
                            try {
                                const staticRenditions = asset.static_renditions;
                                if (staticRenditions && staticRenditions.files) {
                                    const files = staticRenditions.files || [];
                                    const readyFiles = files.filter((file: any) => file.status === 'ready');
                                    const preparingFiles = files.filter((file: any) => file.status === 'preparing');
                                    const erroredFiles = files.filter((file: any) => file.status === 'errored');

                                    if (readyFiles.length > 0) {
                                        staticRenditionStatus = 'ready';
                                        // Find highest quality ready file
                                        let bestRendition = readyFiles[0];
                                        for (const file of readyFiles) {
                                            const fileWidth = file.width || 0;
                                            const fileHeight = file.height || 0;
                                            const bestWidth = bestRendition.width || 0;
                                            const bestHeight = bestRendition.height || 0;
                                            if (fileWidth * fileHeight > bestWidth * bestHeight) {
                                                bestRendition = file;
                                            }
                                        }
                                        // Construct URL from playback ID and file name
                                        if (playbackId && bestRendition.name) {
                                            staticRenditionUrl = `https://stream.mux.com/${playbackId}/${bestRendition.name}`;
                                        }
                                        staticRenditionFiles = files;
                                    } else if (preparingFiles.length > 0) {
                                        staticRenditionStatus = 'preparing';
                                        staticRenditionFiles = files;
                                    } else if (erroredFiles.length > 0) {
                                        staticRenditionStatus = 'errored';
                                        staticRenditionFiles = files;
                                    } else {
                                        staticRenditionStatus = 'unknown';
                                        staticRenditionFiles = files;
                                    }
                                } else {
                                    staticRenditionStatus = 'not_configured';
                                }
                            } catch (staticRenditionError) {
                                console.warn(`[Mux Webhook] Error processing static renditions for asset ${assetId}:`, staticRenditionError);
                            }

                            // Upsert: update if muxAssetId exists, otherwise insert
                            // muxAssetId is globally unique in Mux, so we use it as the unique identifier
                            const recording = await (prisma.streamRecording.upsert as any)({
                                where: {
                                    muxAssetId: assetId
                                },
                                update: {
                                    playbackId: playbackId,
                                    status: status,
                                    duration: duration || null,
                                    maxStoredFrameRate: maxStoredFrameRate || null,
                                    maxStoredResolution: maxStoredResolution || null,
                                    aspectRatio: aspectRatio || null,
                                    muxCreatedAt: muxCreatedAt,
                                    muxUpdatedAt: muxUpdatedAt,
                                    assetData: asset as any, // Update full asset data
                                    staticRenditionStatus: staticRenditionStatus as any,
                                    staticRenditionUrl: staticRenditionUrl as any,
                                    staticRenditionFiles: staticRenditionFiles as any
                                },
                                create: {
                                    muxLiveStreamId: liveStreamId,
                                    muxAssetId: assetId,
                                    playbackId: playbackId,
                                    status: status,
                                    duration: duration || null,
                                    maxStoredFrameRate: maxStoredFrameRate || null,
                                    maxStoredResolution: maxStoredResolution || null,
                                    aspectRatio: aspectRatio || null,
                                    muxCreatedAt: muxCreatedAt,
                                    muxUpdatedAt: muxUpdatedAt,
                                    assetData: asset as any, // Store full asset data for future reference
                                    staticRenditionStatus: staticRenditionStatus as any,
                                    staticRenditionUrl: staticRenditionUrl as any,
                                    staticRenditionFiles: staticRenditionFiles as any
                                }
                            });

                            console.log(`[Mux Webhook] ✅ Upserted recording for asset ${assetId} (playbackId: ${playbackId})`);
                            return { success: true, assetId };
                        } catch (assetError) {
                            console.error(`[Mux Webhook] ❌ Failed to upsert asset ${asset.id}:`, assetError);
                            return { success: false, assetId: asset.id, error: assetError };
                        }
                    });

                    // Wait for all upserts to complete
                    const results = await Promise.all(upsertPromises);
                    const successful = results.filter(r => r.success).length;
                    const failed = results.filter(r => !r.success).length;

                    console.log(`[Mux Webhook] ✅ Successfully processed ${successful} asset(s), ${failed} failed`);
                    
                    // Update total VOD duration for this stream after all assets are processed
                    await updateTotalVodDuration(liveStreamId);
                } else {
                    console.log(`[Mux Webhook] No assets found for stream ${liveStreamId}`);
                }
            } catch (assetFetchError) {
                console.error(`[Mux Webhook] ❌ Error fetching/storing assets for stream ${liveStreamId}:`, assetFetchError);
                // Don't fail the entire webhook if asset fetching fails
            }

      // Send real-time update to frontend
      if (stream && stream.dareMint && stream.playerWallet) {
        const endEvent: StreamEndedEvent = {
          dareMint: stream.dareMint,
          muxId: liveStreamId,
          playerWallet: stream.playerWallet,
                    timestamp: Date.now()
        };

        await sendDareUpdate(stream.dareMint, {
                    type: 'stream-ended',
                    data: endEvent
        });
      }
    } else {
            console.warn(`[Mux Webhook] No stream found for live_stream_id: ${liveStreamId}`);
    }
  } catch (err) {
        console.error('[Mux Webhook] Error handling stream disabled:', err);
  }
}

/**
 * Handle stream status change events
 * Updates the stream status in database and broadcasts to frontend
 */
async function handleStreamStatusChange(event: any) {
  try {
    const liveStreamId = event.data?.id;

    if (!liveStreamId) {
      console.warn("[Mux Webhook] No live_stream_id in status change event");
      return;
    }

    // Get status directly from event data
    const status = event.data?.status as
      | "idle"
      | "active"
      | "connected"
      | "disconnected"
      | "recording"
      | "disabled";

    console.log(
      `[Mux Webhook] Stream status change: ${liveStreamId} -> ${status}`
    );

    // Get stream info before updating
    const stream = await prisma.liveStream.findFirst({
      where: { muxId: liveStreamId },
    });

    if (!stream) {
      console.warn(
        `[Mux Webhook] No stream found for live_stream_id: ${liveStreamId}`
      );
      return;
    }

    // Check if status actually changed to avoid redundant updates
    if (stream.status === status) {
      console.log(
        `[Mux Webhook] Status unchanged (${status}), skipping update to prevent loop`
      );
      return;
    }

    // Update the stream status in database
    await prisma.liveStream.updateMany({
      where: { muxId: liveStreamId },
      data: { status: status },
    });

    console.log(
      `[Mux Webhook] Updated stream ${liveStreamId} status to: ${status} in database`
    );

    // Send real-time update to frontend ONLY for meaningful status changes
    // Skip 'created' and 'recording' to reduce event spam
    const shouldNotifyFrontend = !["created", "recording"].includes(status);

    if (stream.dareMint && shouldNotifyFrontend) {
      const statusEvent: StreamStatusChangeEvent = {
        dareMint: stream.dareMint,
        muxId: liveStreamId,
        status,
        playerWallet: stream.playerWallet, // Include wallet for precise matching
        timestamp: Date.now(),
      };

      console.log(
        `[Mux Webhook] Sending Pusher notification for status change:`,
        {
          dare: stream.dareMint,
          wallet: stream.playerWallet,
          status: status,
          muxId: liveStreamId,
        }
      );

      await sendDareUpdate(stream.dareMint, {
        type: "stream-status-change",
        data: statusEvent,
      });
    } else if (!shouldNotifyFrontend) {
      console.log(
        `[Mux Webhook] Skipping Pusher notification for '${status}' status (internal state only)`
      );
    } else {
      console.warn(
        `[Mux Webhook] Cannot send Pusher event - stream has no dareMint`
      );
    }
  } catch (err) {
    console.error("[Mux Webhook] Error handling stream status change:", err);
  }
}

/**
 * GET /api/live-stream/download-url/:assetId
 * Gets the master download URL for a Mux asset (from live stream recording)
 * Updates the asset's master_access to "temporary" and retrieves the master URL
 * 
 * Returns: { success: true, masterUrl: string } or { success: false, error: string }
 */
router.get("/download-url/:assetId", async (req: Request, res: Response) => {
  try {
    const { assetId } = req.params;

    if (!assetId) {
      return res.status(400).json({
        success: false,
        error: "assetId is required",
      });
    }

    console.log("[LiveStream] Getting download URL for asset:", assetId);

    const result = await getService().getAssetDownloadUrl(assetId);

    if (!result.success) {
      return res.status(500).json(result);
    }

    res.json({
      success: true,
      masterUrl: result.masterUrl,
    });
  } catch (err) {
    console.error("[LiveStream] Error getting download URL:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * GET /api/live-stream/download/:assetId
 * Returns the download URL for a Mux asset
 * Frontend can use this URL directly to download the file
 * 
 * Query params:
 *   - filename: Optional filename (for reference, frontend can use this when triggering download)
 */
router.get("/download/:assetId", async (req: Request, res: Response) => {
  try {
    const { assetId } = req.params;
    const filename = req.query.filename as string || `asset-${assetId}.mp4`;

    if (!assetId) {
      return res.status(400).json({
        success: false,
        error: "assetId is required",
      });
    }

    console.log("[LiveStream] Getting download URL for asset:", assetId);

    const result = await getService().getAssetDownloadUrl(assetId);

    if (!result.success || !result.masterUrl) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to get download URL",
      });
    }

    // Simply return the URL - frontend will handle the download
    res.json({
      success: true,
      downloadUrl: result.masterUrl,
      filename: filename,
    });
  } catch (err) {
    console.error("[LiveStream] Error getting download URL:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * GET /api/livestream/vods/:muxId
 * Fetches all VOD assets (from StreamRecording table) for a specific stream
 * Returns all assets associated with a muxId (live stream ID)
 * 
 * This is used when user clicks on a stream to view all its assets
 */
router.get("/vods/:muxId", async (req: Request, res: Response) => {
  try {
    const { muxId } = req.params;

    if (!muxId) {
      return res.status(400).json({
        success: false,
        error: "muxId is required",
      });
    }

    console.log("[LiveStream] Fetching VODs for stream:", muxId);

    // Step 1: Fetch all StreamRecording records for this muxId
    let recordings = await prisma.streamRecording.findMany({
      where: {
        muxLiveStreamId: muxId,
      },
      orderBy: {
        muxCreatedAt: "asc", // Oldest first (part 1, part 2, etc.)
      },
    });

    // Step 2: Get the stream info for additional context
    const stream = await prisma.liveStream.findUnique({
      where: { muxId },
      select: {
        dareMint: true,
        playerWallet: true,
        createdAt: true,
        streamType: true,
        assetId: true,
        assetPlaybackId: true,
        assetDuration: true,
        assetCreatedAt: true,
        active: true,
        status: true,
        playbackId: true,
      },
    });

    // Step 2.5: Check if stream is active and not disabled - if so, return live stream info
    if (stream && stream.active === true && stream.status !== "disabled" && stream.playbackId) {
      console.log(`[LiveStream] Stream ${muxId} is active and not disabled - returning live stream info`);
      
      res.json({
        success: true,
        data: {
          muxId,
          stream: {
            dareMint: stream.dareMint,
            playerWallet: stream.playerWallet,
            createdAt: stream.createdAt,
            streamType: stream.streamType,
          },
          isLive: true,
          livePlaybackId: stream.playbackId,
          vods: [], // No VODs when stream is live
          totalAssets: 0,
        },
      });
      return;
    }

    // Step 3: If no recordings found in StreamRecording table, fallback to LiveStream table
    if (!recordings || recordings.length === 0) {
      console.log(`[LiveStream] No VODs found in StreamRecording table for stream ${muxId}, checking LiveStream table...`);
      
      // If stream has assetId and assetPlaybackId, create a fallback VOD
      if (stream && stream.assetId && stream.assetPlaybackId) {
        console.log(`[LiveStream] Found asset in LiveStream table, creating fallback VOD for stream ${muxId}`);
        
        // Create a fallback VOD object from LiveStream data
        const fallbackVod = {
          id: `fallback-${stream.assetId}`,
          muxAssetId: stream.assetId,
          playbackId: stream.assetPlaybackId,
          status: "ready", // Assume ready if it exists
          duration: stream.assetDuration,
          maxStoredFrameRate: null,
          maxStoredResolution: null,
          aspectRatio: null,
          muxCreatedAt: stream.assetCreatedAt,
          muxUpdatedAt: stream.assetCreatedAt,
          staticRenditionStatus: null, // Unknown from LiveStream
          staticRenditionUrl: null,
          staticRenditionFiles: null,
          thumbnailUrl: stream.assetPlaybackId
            ? `https://image.mux.com/${stream.assetPlaybackId}/animated.gif?width=320`
            : null,
          playbackUrl: stream.assetPlaybackId
            ? `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`
            : null,
        };

        // Format the response with fallback VOD
        const vods = [fallbackVod];

        console.log(`[LiveStream] Found ${vods.length} fallback VOD(s) for stream ${muxId} from LiveStream table`);

        res.json({
          success: true,
          data: {
            muxId,
            stream: stream
              ? {
                  dareMint: stream.dareMint,
                  playerWallet: stream.playerWallet,
                  createdAt: stream.createdAt,
                  streamType: stream.streamType,
                }
              : null,
            vods: vods,
            totalAssets: vods.length,
          },
        });
        return;
      }

      // If no asset found in LiveStream either, return empty
      console.log(`[LiveStream] No VODs found in StreamRecording or LiveStream table for stream ${muxId}`);
      res.json({
        success: true,
        data: {
          muxId,
          stream: stream
            ? {
                dareMint: stream.dareMint,
                playerWallet: stream.playerWallet,
                createdAt: stream.createdAt,
                streamType: stream.streamType,
              }
            : null,
          vods: [],
          totalAssets: 0,
        },
      });
      return;
    }

    // Step 4: Format the response from StreamRecording table
    const vods = recordings.map((recording) => ({
      id: recording.id,
      muxAssetId: recording.muxAssetId,
      playbackId: recording.playbackId,
      status: recording.status,
      duration: recording.duration,
      maxStoredFrameRate: recording.maxStoredFrameRate,
      maxStoredResolution: recording.maxStoredResolution,
      aspectRatio: recording.aspectRatio,
      muxCreatedAt: recording.muxCreatedAt,
      muxUpdatedAt: recording.muxUpdatedAt,
      // Static rendition info (using type assertion until Prisma client is regenerated)
      staticRenditionStatus: (recording as any).staticRenditionStatus || null,
      staticRenditionUrl: (recording as any).staticRenditionUrl || null,
      staticRenditionFiles: (recording as any).staticRenditionFiles || null,
      // Thumbnail URL (constructed from playback ID)
      thumbnailUrl: recording.playbackId
        ? `https://image.mux.com/${recording.playbackId}/animated.gif?width=320`
        : null,
      // HLS playback URL
      playbackUrl: recording.playbackId
        ? `https://stream.mux.com/${recording.playbackId}.m3u8`
        : null,
    }));

    console.log(`[LiveStream] Found ${vods.length} VOD(s) for stream ${muxId} from StreamRecording table`);

    res.json({
      success: true,
      data: {
        muxId,
        stream: stream
          ? {
              dareMint: stream.dareMint,
              playerWallet: stream.playerWallet,
              createdAt: stream.createdAt,
              streamType: stream.streamType,
            }
          : null,
        vods: vods,
        totalAssets: vods.length,
      },
    });
  } catch (err) {
    console.error("[LiveStream] Error fetching VODs:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

export default router;
