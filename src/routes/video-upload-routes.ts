import { Router, Request, Response } from "express";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { VideoUploadService } from "../services/video-upload-service";
import https from "https";
import http from "http";
import { URL } from "url";

const router = Router();

// Initialize connection and service
const connection = new Connection(
  process.env.SOLANA_RPC_URL || "http://localhost:8899",
  "confirmed"
);

// Create a wallet for the service (only used for reading data, not signing transactions)
const serviceWallet = Keypair.generate();

// Helper to make DareConfiguration objects
const makeConfig = () => ({
  feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
  tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
  darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
  darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
});

// Factory function to create service instance
const createUploadService = () => {
  return new VideoUploadService(connection);
};

/**
 * POST /api/video-upload/initiate
 * Step 1: Initialize video upload - Creates Mux direct upload URL
 * Body params: { corsOrigin?: string } (optional, defaults to request origin)
 * Returns: { success: true, uploadUrl: string, uploadId: string }
 */
router.post("/initiate", async (req: Request, res: Response) => {
  try {
    // Get CORS origin from request or use default
    const corsOrigin =
      req.body.corsOrigin || req.headers.origin || "http://localhost:5173";

    console.log(
      "[VideoUpload] Initializing upload with CORS origin:",
      corsOrigin
    );

    const service = createUploadService();
    const result = await service.initializeUpload(corsOrigin);

    if (!result.success) {
      return res.status(500).json(result);
    }

    res.json({
      success: true,
      url: result.uploadUrl,
      id: result.uploadId,
    });
  } catch (err) {
    console.error("[VideoUpload] Error initializing upload:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * POST /api/video-upload/complete
 * Step 2: Create stream record for uploaded video
 *
 * Body params: {
 *   dareMint: string,
 *   playerWallet: string,
 *   uploadId: string
 * }
 *
 * Returns: {
 *   success: true,
 *   uploadId: string,
 *   muxId: string,
 *   playbackId: string
 * }
 */
router.post("/complete", async (req: Request, res: Response) => {
  try {
    const { dareMint, playerWallet, uploadId } = req.body;

    // Validate required fields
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

    // Validate PublicKey formats
    try {
      new PublicKey(dareMint);
      new PublicKey(playerWallet);
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid PublicKey format for dareMint or playerWallet",
      });
    }

    console.log("[VideoUpload] Completing upload:", {
      dareMint: dareMint.slice(0, 8) + "...",
      playerWallet: playerWallet.slice(0, 8) + "...",
      uploadId,
    });

    const service = createUploadService();
    const result = await service.completeUpload(
      dareMint,
      playerWallet,
      uploadId
    );

    if (!result.success) {
      return res.status(500).json(result);
    }

    res.json(result);
  } catch (err) {
    console.error("[VideoUpload] Error completing upload:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * DELETE /api/video-upload/cleanup/:uploadId
 * Cleanup/rollback endpoint - Removes stream record if upload flow failed
 * Body params: none
 * Returns: { success: boolean, error?: string }
 */
router.delete("/cleanup/:uploadId", async (req: Request, res: Response) => {
  try {
    const { uploadId } = req.params;

    if (!uploadId) {
      return res.status(400).json({
        success: false,
        error: "uploadId is required",
      });
    }

    console.log("[VideoUpload] Cleanup requested for upload:", uploadId);

    const service = createUploadService();
    const result = await service.cleanupFailedUpload(uploadId);

    if (!result.success) {
      return res.status(500).json(result);
    }

    res.json(result);
  } catch (err) {
    console.error("[VideoUpload] Error during cleanup:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * GET /api/video-upload/download-url/:assetId
 * Gets the master download URL for a Mux asset
 * Updates the asset's master_access to "direct" and retrieves the master URL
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

    console.log("[VideoUpload] Getting download URL for asset:", assetId);

    const service = createUploadService();
    const result = await service.getAssetDownloadUrl(assetId);

    if (!result.success) {
      return res.status(500).json(result);
    }

    res.json({
      success: true,
      masterUrl: result.masterUrl,
    });
  } catch (err) {
    console.error("[VideoUpload] Error getting download URL:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

/**
 * GET /api/video-upload/download/:assetId
 * Downloads a Mux asset by streaming it from Mux to the client
 * Updates the asset's master_access to "direct", retrieves the master URL,
 * and streams the file back to the client for download
 * 
 * Query params:
 *   - filename: Optional filename for the download (defaults to asset-{assetId}.mp4)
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

    console.log("[VideoUpload] Downloading asset:", assetId);

    const service = createUploadService();
    const result = await service.getAssetDownloadUrl(assetId);

    if (!result.success || !result.masterUrl) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to get download URL",
      });
    }

    // Fetch the file from Mux and stream it to the client
    console.log("[VideoUpload] Streaming file from Mux...");
    
    const masterUrlStr = result.masterUrl;
    const masterUrl = new URL(masterUrlStr);
    const isHttps = masterUrl.protocol === 'https:';
    const httpModule = isHttps ? https : http;

    // Stream the file from Mux to the client
    return new Promise<void>((resolve, reject) => {
      const request = httpModule.get(masterUrlStr, (muxResponse) => {
        // Check if request was successful
        if (muxResponse.statusCode && muxResponse.statusCode >= 300) {
          reject(new Error(`Failed to fetch asset from Mux: ${muxResponse.statusCode} ${muxResponse.statusMessage}`));
          return;
        }

        // Set headers for file download
        const contentType = muxResponse.headers['content-type'] || "video/mp4";
        const contentLength = muxResponse.headers['content-length'];
        
        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        if (contentLength) {
          res.setHeader("Content-Length", contentLength);
        }

        // Stream the response to the client
        muxResponse.pipe(res);

        muxResponse.on('end', () => {
          console.log("[VideoUpload] File download completed");
          resolve();
        });

        muxResponse.on('error', (error) => {
          console.error("[VideoUpload] Error streaming file:", error);
          reject(error);
        });
      });

      request.on('error', (error) => {
        console.error("[VideoUpload] Error making request to Mux:", error);
        reject(error);
      });
    });
  } catch (err) {
    console.error("[VideoUpload] Error downloading asset:", err);
    res.status(500).json({
      success: false,
      error: (err as Error).message,
    });
  }
});

export default router;
