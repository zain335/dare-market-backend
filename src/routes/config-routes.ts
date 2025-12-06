import { Router, Request, Response } from "express";
import { Connection } from "@solana/web3.js";
import { ConfigService } from "../services/config-service";

const router = Router();

// Initialize connection
const connection = new Connection(
  process.env.SOLANA_RPC_URL || "http://localhost:8899",
  "confirmed"
);

/**
 * POST /api/config/init
 *
 * Builds an unsigned initialization transaction for the program configuration PDA.
 * The owner must sign and submit this transaction via their frontend wallet.
 *
 * Environment Variables Required:
 * - OWNER_ADDRESS: Public key of the program owner/authority
 * - SOLANA_RPC_URL: Solana RPC endpoint
 *
 * Request Body: None (uses OWNER_ADDRESS from environment)
 *
 * Response:
 * {
 *   "success": true,
 *   "transaction": "base64-encoded-unsigned-transaction",
 *   "configPDA": "config-pda-address",
 *   "message": "Init transaction created. Sign and send using your wallet."
 * }
 *
 * Error Response:
 * {
 *   "success": false,
 *   "error": "Error message"
 * }
 */
router.post("/init", async (req: Request, res: Response) => {
  try {
    console.log("[POST /api/config/init] Received init transaction request");

    // Get owner address from environment variable
    const ownerAddress = process.env.OWNER_ADDRESS;

    if (!ownerAddress) {
      console.error("[POST /api/config/init] OWNER_ADDRESS not configured");
      return res.status(500).json({
        success: false,
        error:
          "OWNER_ADDRESS environment variable not configured. Please set the program owner's public key in .env",
      });
    }

    console.log("[POST /api/config/init] Using owner address:", ownerAddress);

    // Initialize config service
    const configService = new ConfigService(connection);

    // Build init transaction
    const result = await configService.buildInitTransaction({
      ownerPublicKey: ownerAddress,
    });

    if (!result.success) {
      console.error("[POST /api/config/init] Failed to build transaction:", result.error);
      return res.status(400).json({
        success: false,
        error: result.error || "Failed to build init transaction",
      });
    }

    console.log("[POST /api/config/init] Transaction built successfully:", {
      configPDA: result.configPDA,
    });

    return res.status(200).json({
      success: true,
      transaction: result.transaction,
      configPDA: result.configPDA,
      message: result.message,
    });
  } catch (error) {
    console.error("[POST /api/config/init] Unexpected error:", error);
    return res.status(500).json({
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while building init transaction",
    });
  }
});

/**
 * GET /api/config
 *
 * Fetches the current program configuration.
 * Returns initialization status and full configuration data if initialized.
 *
 * Request: None
 *
 * Response (Not Initialized):
 * {
 *   "success": true,
 *   "initialized": false,
 *   "configPDA": "config-pda-address"
 * }
 *
 * Response (Initialized):
 * {
 *   "success": true,
 *   "initialized": true,
 *   "configPDA": "config-pda-address",
 *   "config": {
 *     // Basic Status
 *     "initialized": true,
 *     "isEnabled": true,
 *     "owner": "owner-public-key",
 *
 *     // Financial Settings (amounts in lamports and SOL)
 *     "darePayoutMin": "100000000",
 *     "darePayoutMinSOL": 0.1,
 *     "darePayoutMax": "100000000000",
 *     "darePayoutMaxSOL": 100,
 *     "creationFee": "50000000",
 *     "creationFeeSOL": 0.05,
 *     // ... more fields
 *   }
 * }
 *
 * Error Response:
 * {
 *   "success": false,
 *   "initialized": false,
 *   "error": "Error message"
 * }
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    console.log("[GET /api/config] Received configuration request");

    // Initialize config service
    const configService = new ConfigService(connection);

    // Fetch configuration
    const result = await configService.getConfiguration();

    if (!result.success) {
      console.error("[GET /api/config] Failed to fetch configuration:", result.error);
      return res.status(500).json({
        success: false,
        initialized: false,
        error: result.error || "Failed to fetch configuration",
      });
    }

    console.log("[GET /api/config] Configuration fetched successfully:", {
      initialized: result.initialized,
      configPDA: result.configPDA,
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error("[GET /api/config] Unexpected error:", error);
    return res.status(500).json({
      success: false,
      initialized: false,
      error:
        error instanceof Error
          ? error.message
          : "An unexpected error occurred while fetching configuration",
    });
  }
});

export default router;
