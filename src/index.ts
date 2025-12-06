import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import dotenv from "dotenv";
import express from "express";
import { Server } from "http";
import adminRoutes from "./routes/admin-routes";
import bondingCurveRoutes from "./routes/bonding-curve-routes";
import buyRoutes from "./routes/buy-routes";
import chatRoutes from "./routes/chat-routes";
import configRoutes from "./routes/config-routes";
import dareListRoutes from "./routes/dare-list-routes";
import dareRoutes from "./routes/dare-routes";
import dareSubmissionRoutes from "./routes/dare-submission-routes";
import donationRoutes from "./routes/donation-routes";
import historyRoutes from "./routes/history-routes";
import leaderboardRoutes from "./routes/leaderboard-routes";
import liveStreamRoutes from "./routes/live-stream-routes";
import moderatorRoutes from "./routes/moderator-routes";
import nextLevelDareRoutes from "./routes/next-level-dare-routes";
import notificationRoutes from "./routes/notification-routes";
import profileRoutes from "./routes/profile-routes";
import sellRoutes from "./routes/sell-routes";
import topUpRoutes from "./routes/topup-routes";
import videoUploadRoutes from "./routes/video-upload-routes";
import withdrawRoutes from "./routes/withdraw-routes";
import { startScheduler } from "./services/next-level-scheduler";

// Load environment variables
dotenv.config();

export const app = express();

// Parse allowed origins from environment variable
const allowedOriginsEnv = process.env.ALLOWED_ORIGINS || "";
const allowedOrigins = allowedOriginsEnv
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

// Check if running in test environment
const isTestEnvironment = process.env.NODE_ENV === "test";

// Health check endpoint - BEFORE CORS middleware to allow unrestricted access
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    message: "Server is running and healthy in prod:14",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// Custom CORS middleware - allows authenticated requests and whitelisted origins
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const hasAuthHeader = req.headers.authorization;

  // Test mode: Allow all origins
  if (isTestEnvironment) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, PATCH"
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization"
    );

    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    return next();
  }

  // Allow requests with Authorization header (Next.js API routes with admin JWT or Privy token)
  if (hasAuthHeader && !origin) {
    console.log("[CORS] Allowing authenticated server-to-server request");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, PATCH"
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization"
    );

    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    return next();
  }

  // For browser requests with Origin header, validate against whitelist
  if (origin) {
    if (allowedOrigins.length === 0) {
      console.error("[CORS] No ALLOWED_ORIGINS configured");
      return res.status(403).json({ error: "CORS not configured" });
    }

    if (allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, POST, PUT, DELETE, PATCH"
      );
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization"
      );

      if (req.method === "OPTIONS") {
        return res.sendStatus(200);
      }
      return next();
    } else {
      console.warn(`[CORS] Rejected origin: ${origin}`);
      return res.status(403).json({ error: "Not allowed by CORS" });
    }
  }

  // Reject requests without Origin and without Authorization
  console.warn(
    "[CORS] Rejected request without Origin or Authorization header"
  );
  return res.status(403).json({ error: "Origin header required" });
});

app.use(express.json());

// Request logger middleware
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  // Log the incoming request
  console.log(`[${timestamp}] ${req.method} ${req.path}`);

  next();
});

// Routes
app.use("/api/admin", adminRoutes);
app.use("/api/config", configRoutes);
app.use("/api/dares", dareRoutes);
app.use("/api/dares", dareListRoutes);
app.use("/api/dares", dareSubmissionRoutes);
app.use("/api/dares", historyRoutes);
app.use("/api/dares/next-level", nextLevelDareRoutes);
app.use("/api/buy", buyRoutes);
app.use("/api/moderator", moderatorRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/sell", sellRoutes);
app.use("/api/withdraw", withdrawRoutes);
app.use("/api/topup", topUpRoutes);
app.use("/api/livestream", liveStreamRoutes);
app.use("/api/video-upload", videoUploadRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/donate", donationRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/bonding-curve", bondingCurveRoutes);

// Error handling middleware
app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    console.error(err.stack);
    res.status(500).json({ error: "Something broke!" });
  }
);

// Only start the HTTP listener if this file is executed directly (e.g. `node dist/index.js`).
// When imported (e.g. in tests) the consumer can start its own listener or use the `app` directly.
let serverInstance: Server | undefined;
if (require.main === module) {
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  serverInstance = app.listen(port, () => {
    console.log(`Server is running on port ${port}`);
    console.log(
      `[CORS] Mode: ${
        isTestEnvironment
          ? "TEST (all origins allowed)"
          : "PRODUCTION (strict with localhost bypass)"
      }`
    );
    if (!isTestEnvironment) {
      console.log(
        `[CORS] Allowed origins: ${
          allowedOrigins.length > 0
            ? allowedOrigins.join(", ")
            : "NONE (all requests will be rejected)"
        }`
      );
      console.log(
        "[CORS] Auth bypass: Enabled (allows authenticated server-to-server calls without Origin header)"
      );
    }
  });

  // Start realtime WS
  // if (process.env.REALTIME_ONLY_PORT) {
  //     console.log('[Realtime] Standalone mode detected (REALTIME_ONLY_PORT set); skipping in-app realtime startup');
  // } else {
  //     startRealtimeServer(serverInstance as Server);
  // }
  // attachDoubleDonkeyWs(serverInstance as Server);

  // Start next-level dare scheduler
  try {
    const connection = new Connection(
      process.env.SOLANA_RPC_URL || "http://localhost:8899",
      "confirmed"
    );
    const serviceWallet = Keypair.generate();
    const config = {
      feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
      tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
      darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
      darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
    };

    startScheduler(connection, config, serviceWallet);
    console.log("Next-level dare scheduler started");
  } catch (error) {
    console.error("Failed to start next-level scheduler:", error);
  }
}

export const server = serverInstance;
