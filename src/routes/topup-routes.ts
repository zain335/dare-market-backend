import express from "express";
import { TopUpService } from "../services/topup-service";

const router = express.Router();

// Factory getter so tests that don't configure Fireblocks won't crash at import time
function getTopUpService(): TopUpService {
  if (!(global as any)._topUpServiceInstance) {
    try {
      (global as any)._topUpServiceInstance = new TopUpService();
    } catch (err) {
      console.error("TopUpService initialisation failed:", err);
      throw err;
    }
  }
  return (global as any)._topUpServiceInstance as TopUpService;
}

// Check if Fireblocks is properly configured
function isFireblocksConfigured(): boolean {
  const apiKey = process.env.FIREBLOCKS_API_KEY;
  const secretKeyPath = process.env.FIREBLOCKS_SECRET_KEY_PATH;

  if (!apiKey || !secretKeyPath) {
    return false;
  }

  try {
    const fs = require("fs");
    fs.accessSync(secretKeyPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

// GET /address/:tokenMint – returns Fireblocks deposit address for the dare
router.get("/address/:tokenMint", async (req, res) => {
  try {
    // Check if Fireblocks is configured
    if (!isFireblocksConfigured()) {
      return res.status(503).json({
        success: false,
        error:
          "TopUp service is not configured. Missing Fireblocks credentials or secret key file.",
      });
    }

    const topUpService = getTopUpService();
    const { tokenMint } = req.params;
    const resp = await topUpService.getDepositAddress(tokenMint);
    if (resp.success) {
      res.json(resp);
    } else {
      res.status(400).json(resp);
    }
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

// POST /webhook – Fireblocks webhook listener (no auth yet)
router.post("/webhook", async (req, res) => {
  try {
    // Check if Fireblocks is configured
    if (!isFireblocksConfigured()) {
      return res.status(503).json({
        success: false,
        error:
          "TopUp service is not configured. Missing Fireblocks credentials or secret key file.",
      });
    }

    const topUpService = getTopUpService();
    await topUpService.handleWebhook(req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

export default router;
