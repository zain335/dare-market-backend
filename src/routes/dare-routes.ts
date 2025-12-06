import {
  Connection,
  Keypair,
  PublicKey,
  Transaction
} from "@solana/web3.js";
import { Request, Response, Router } from "express";
import { prisma } from "../db/prisma-client";
import { authenticatePrivyToken } from "../middleware/auth-middleware";
import { DareAcceptService } from "../services/dare-accept-service";
import { DareCreationService } from "../services/dare-creation-service";
import { DareTokenlessAcceptService } from "../services/dare-tokenless-accept-service";
import { DareTokenlessCreationService } from "../services/dare-tokenless-creation-service";
import { NotificationService } from "../services/notification-service";
import {
  AcceptDareRequest,
  AcceptDareTokenlessRequest,
  CreateDareRequest,
  CreateDareTokenlessRequest,
} from "../types/dare";
import { ValidationError } from "../utils/dare-utils";
import { isUserEmbeddedWallet } from "../utils/wallet-validation-utils";
import { adminAuthMiddleware } from "../middleware/admin-auth";

const router = Router();
const connection = new Connection(
  process.env.SOLANA_RPC_URL || "http://localhost:8899",
  "confirmed"
);

// Load service wallet from feePayer.json for gasless transaction support
const feePayerSecretKey = require("../../feePayer.json");
const serviceWallet = Keypair.fromSecretKey(new Uint8Array(feePayerSecretKey));

// Rate limiting storage for gasless transactions (in-memory)
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

/**
 * Check rate limit for gasless transactions
 * @param walletAddress - Player wallet address
 * @returns Rate limit status with remaining attempts and reset time
 */
function checkRateLimit(walletAddress: string): {
  allowed: boolean;
  remaining: number;
  resetAt: number;
} {
  const maxAttempts = parseInt(process.env.GASLESS_RATE_LIMIT_MAX || "10");
  const windowHours = parseInt(
    process.env.GASLESS_RATE_LIMIT_WINDOW_HOURS || "24"
  );
  const now = Date.now();

  const record = rateLimitStore.get(walletAddress);

  // No record or expired
  if (!record || now > record.resetAt) {
    const resetAt = now + windowHours * 60 * 60 * 1000;
    rateLimitStore.set(walletAddress, {
      count: 1,
      resetAt,
    });
    return { allowed: true, remaining: maxAttempts - 1, resetAt };
  }

  // Check if limit exceeded
  if (record.count >= maxAttempts) {
    return { allowed: false, remaining: 0, resetAt: record.resetAt };
  }

  // Increment count
  record.count++;
  rateLimitStore.set(walletAddress, record);
  return {
    allowed: true,
    remaining: maxAttempts - record.count,
    resetAt: record.resetAt,
  };
}

// helper to make DareConfiguration objects
const makeConfig = () => ({
  feeRecipient: new PublicKey(process.env.FEE_RECIPIENT_ADDRESS!),
  tokenProgram: new PublicKey(process.env.TOKEN_PROGRAM_ADDRESS!),
  darePayoutMin: BigInt(process.env.DARE_PAYOUT_MIN || "1000000000"),
  darePayoutMax: BigInt(process.env.DARE_PAYOUT_MAX || "100000000000"),
});

// Middleware to validate request body
const validateRequest = (req: Request, res: Response, next: Function) => {
  const {
    creatorPublicKey,
    ipfsCid,
    payoutSol,
    openDurationHours,
    isStreamOnly,
  } = req.body;

  // Validate creator public key
  if (!creatorPublicKey || typeof creatorPublicKey !== "string") {
    return res.status(400).json({ error: "Invalid creator public key" });
  }

  // Validate PublicKey format
  try {
    new PublicKey(creatorPublicKey);
  } catch (error) {
    return res.status(400).json({ error: "Invalid creator public key format" });
  }

  // Validate IPFS CID
  if (!ipfsCid || typeof ipfsCid !== "string") {
    return res.status(400).json({ error: "Invalid IPFS CID" });
  }

  // Basic IPFS CID format validation (should start with Qm or be a CIDv1)
  if (
    !ipfsCid.match(
      /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[A-Za-z2-7]{58}|[A-Za-z2-7]{59})$/
    )
  ) {
    return res.status(400).json({ error: "Invalid IPFS CID format" });
  }

  // Validate payout amount
  if (!payoutSol || typeof payoutSol !== "number" || payoutSol <= 0) {
    return res.status(400).json({ error: "Invalid payout amount" });
  }

  // Validate payout range (using same values as config)
  const darePayoutMin =
    parseFloat(process.env.DARE_PAYOUT_MIN || "1000000000") / 1000000000; // Convert lamports to SOL
  const darePayoutMax =
    parseFloat(process.env.DARE_PAYOUT_MAX || "100000000000") / 1000000000; // Convert lamports to SOL

  if (payoutSol < darePayoutMin || payoutSol > darePayoutMax) {
    return res.status(400).json({
      error: `Payout must be between ${darePayoutMin} and ${darePayoutMax} SOL`,
    });
  }

  // Validate duration
  if (
    !openDurationHours ||
    typeof openDurationHours !== "number" ||
    openDurationHours <= 0
  ) {
    return res.status(400).json({ error: "Invalid duration" });
  }

  // Validate duration range (reasonable limits)
  if (openDurationHours < 1 || openDurationHours > 8760) {
    // 1 hour to 1 year
    return res
      .status(400)
      .json({ error: "Duration must be between 1 and 8760 hours" });
  }

  // Validate isStreamOnly (optional boolean)
  if (isStreamOnly !== undefined && typeof isStreamOnly !== "boolean") {
    return res.status(400).json({ error: "isStreamOnly must be a boolean" });
  }

  next();
};

// Factory helpers for the new, specialised services ----------------------------------
const createDareCreationService = () =>
  new DareCreationService(connection, makeConfig(), serviceWallet);

const createDareAcceptService = () =>
  new DareAcceptService(connection, makeConfig(), serviceWallet);

const createDareTokenlessCreationService = () =>
  new DareTokenlessCreationService(connection, makeConfig(), serviceWallet);

const createDareTokenlessAcceptService = () =>
  new DareTokenlessAcceptService(connection, makeConfig(), serviceWallet);

// ----------------------------- CREATE DARE -------------------------------------------
router.post(
  "/create",
  authenticatePrivyToken,
  validateRequest,
  async (req: Request, res: Response) => {
    console.log("[CREATE] incoming request", {
      creatorPublicKey: req.body.creatorPublicKey,
      payoutSol: req.body.payoutSol,
      openDurationHours: req.body.openDurationHours,
      ipfsCid: req.body.ipfsCid?.slice(0, 10) + "...", // truncate
      isStreamOnly: req.body.isStreamOnly || false,
    });
    try {
      // Security check: Users can only create dares for themselves
      const isAuthorized = isUserEmbeddedWallet(req, req.body.creatorPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${req.body.creatorPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
        return;
      }

      const creationService = createDareCreationService();

      const request: CreateDareRequest = {
        creatorPublicKey: req.body.creatorPublicKey,
        ipfsCid: req.body.ipfsCid,
        payoutSol: req.body.payoutSol,
        openDurationHours: req.body.openDurationHours,
        isStreamOnly: req.body.isStreamOnly || false,
      };

      const response = await creationService.createDareTransaction(request);
      if (!response.success) {
        return res.status(400).json({ error: response.error });
      }
      console.log("[CREATE] tx builder response", {
        success: response.success,
        mintAddress: response.mintAddress,
        dareStateAddress: response.dareStateAddress,
      });
      res.json(response);
    } catch (error) {
      if (error instanceof ValidationError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Error creating dare transaction:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// ----------------------------- ACCEPT / STATE ----------------------------------------

const validateAcceptRequest = (req: Request, res: Response, next: Function) => {
  const { playerPublicKey, tokenMint, isMultiAccept } = req.body;

  // Validate player public key
  if (!playerPublicKey || typeof playerPublicKey !== "string") {
    return res.status(400).json({ error: "Invalid player public key" });
  }
  try {
    new PublicKey(playerPublicKey);
  } catch {
    return res.status(400).json({ error: "Invalid player public key format" });
  }

  // Validate token mint
  if (!tokenMint || typeof tokenMint !== "string") {
    return res.status(400).json({ error: "Invalid token mint" });
  }
  try {
    new PublicKey(tokenMint);
  } catch {
    return res.status(400).json({ error: "Invalid token mint format" });
  }

  // Validate isMultiAccept if provided
  if (isMultiAccept !== undefined && typeof isMultiAccept !== "boolean") {
    return res.status(400).json({ error: "isMultiAccept must be a boolean" });
  }
  next();
};

// Get dare state endpoint
router.get("/state/:tokenMint", async (req: Request, res: Response) => {
  try {
    const tokenMint = req.params.tokenMint;
    try {
      new PublicKey(tokenMint);
    } catch {
      return res.status(400).json({ error: "Invalid token mint format" });
    }

    const acceptService = createDareAcceptService();
    const response = await acceptService.getDareState({ tokenMint });
    if (!response.success) {
      return res.status(400).json({ error: response.error });
    }
    // Return response as-is - submissions with stream/recording data are already included in dareState
    res.json({ ...response, submissions: response.dareState?.submissions });
  } catch (error) {
    console.error("Error fetching dare state:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Check eligibility endpoint
router.get(
  "/:tokenMint/check-eligibility",
  authenticatePrivyToken,
  async (req: Request, res: Response) => {
    try {
      const tokenMint = req.params.tokenMint;
      const playerWallet = req.query.playerWallet as string;

      if (!playerWallet) {
        return res.status(400).json({
          success: false,
          error: "playerWallet query parameter is required",
        });
      }

      const isAuthorized = isUserEmbeddedWallet(req, playerWallet);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${playerWallet}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
      }

      // Validate token mint format
      try {
        new PublicKey(tokenMint);
      } catch {
        return res.status(400).json({
          success: false,
          error: "Invalid token mint format",
        });
      }

      // Validate player wallet format
      try {
        new PublicKey(playerWallet);
      } catch {
        return res.status(400).json({
          success: false,
          error: "Invalid player wallet format",
        });
      }

      // Import and use eligibility check service
      const { checkDareEligibility } = await import(
        "../services/dare-eligibility-service"
      );
      const eligibilityCheck = await checkDareEligibility(
        tokenMint,
        playerWallet
      );

      if (!eligibilityCheck.eligible) {
        return res.status(403).json({
          success: false,
          eligible: false,
          error:
            eligibilityCheck.error ||
            "You are not eligible to attempt this dare",
        });
      }

      return res.json({
        success: true,
        eligible: true,
      });
    } catch (error) {
      console.error("Error checking eligibility:", error);
      res.status(500).json({
        success: false,
        error: "Internal server error",
      });
    }
  }
);

// Accept dare transaction endpoint
router.post(
  "/accept",
  authenticatePrivyToken,
  validateAcceptRequest,
  async (req: Request, res: Response) => {
    try {
      // Security check: Users can only accept dares for themselves
      const isAuthorized = isUserEmbeddedWallet(req, req.body.playerPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${req.body.playerPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
      }

      // Check eligibility before allowing dare acceptance
      const { checkDareEligibility } = await import(
        "../services/dare-eligibility-service"
      );
      const eligibilityCheck = await checkDareEligibility(
        req.body.tokenMint,
        req.body.playerPublicKey
      );

      if (!eligibilityCheck.eligible) {
        return res.status(403).json({
          success: false,
          error:
            eligibilityCheck.error ||
            "You are not eligible to attempt this dare",
        });
      }

      const acceptService = createDareAcceptService();

      const request: AcceptDareRequest = {
        playerPublicKey: req.body.playerPublicKey,
        tokenMint: req.body.tokenMint,
        isMultiAccept: req.body.isMultiAccept || false,
      };

      const response = await acceptService.acceptDare(request);
      if (!response.success) {
        return res.status(400).json({ error: response.error });
      }
      res.json(response);
    } catch (error) {
      if (error instanceof ValidationError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Error accepting dare:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Submit player-signed accept transaction (backend pays fee and submits)
router.post(
  "/accept/submit",
  authenticatePrivyToken,
  async (req: Request, res: Response) => {
    try {
      const { signedTransaction, tokenMint, playerPublicKey } = req.body;

      // Validate required fields
      if (!signedTransaction) {
        return res.status(400).json({
          success: false,
          error: "signedTransaction is required",
        });
      }

      if (!tokenMint) {
        return res.status(400).json({
          success: false,
          error: "tokenMint is required",
        });
      }

      if (!playerPublicKey) {
        return res.status(400).json({
          success: false,
          error: "playerPublicKey is required",
        });
      }

      // Security check: Users can only submit accept transactions for themselves
      const isAuthorized = isUserEmbeddedWallet(req, playerPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${playerPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
        return;
      }

      // Check rate limit
      const rateLimit = checkRateLimit(playerPublicKey);
      if (!rateLimit.allowed) {
        const hoursRemaining = Math.ceil(
          (rateLimit.resetAt - Date.now()) / (1000 * 60 * 60)
        );
        return res.status(429).json({
          success: false,
          error: `Rate limit exceeded. You can make ${process.env.GASLESS_RATE_LIMIT_MAX || "10"
            } gasless accepts per ${process.env.GASLESS_RATE_LIMIT_WINDOW_HOURS || "24"
            } hours. Try again in ${hoursRemaining} hours.`,
          remaining: rateLimit.remaining,
          resetAt: new Date(rateLimit.resetAt).toISOString(),
        });
      }

      // Deserialize player-signed transaction
      const transaction = Transaction.from(
        Buffer.from(signedTransaction, "base64")
      );

      // Backend adds its signature as fee payer
      transaction.partialSign(serviceWallet);

      // Submit to Solana network
      const signature = await connection.sendRawTransaction(
        transaction.serialize()
      );

      // Wait for confirmation and check status
      const confirmation = await connection.confirmTransaction(
        signature,
        "confirmed"
      );
      const transactionSuccess = confirmation.value.err === null;

      // Log gasless transaction analytics
      let analyticsLogged = false;
      try {
        await prisma.gaslessTransaction.create({
          data: {
            playerWallet: playerPublicKey,
            transactionType: "accept",
            signature: signature,
            dareMint: tokenMint,
            dareState: null,
            feePaid: 5000n, // typical Solana transaction fee in lamports
            status: transactionSuccess ? "confirmed" : "failed",
          },
        });
        analyticsLogged = true;
      } catch (dbError) {
        console.error("[ACCEPT-SUBMIT] Failed to log analytics:", dbError);
        // Continue - don't fail the request if analytics logging fails
      }

      console.log("[ACCEPT-SUBMIT] Transaction processed:", {
        signature,
        tokenMint,
        playerPublicKey,
        transactionSuccess,
        analyticsLogged,
        remaining: rateLimit.remaining,
      });

      // Send notifications if transaction was successful
      if (transactionSuccess) {
        try {
          const notificationService = new NotificationService();

          // Fetch dare to get creator
          const dare = await prisma.dare.findUnique({
            where: { mint: tokenMint },
            select: { creator: true },
          });

          if (dare) {
            // Notification to creator: Someone accepted your dare
            await notificationService.createNotification({
              wallet: dare.creator,
              type: "TOKENIZED_DARE_ACCEPTED_CREATOR",
              dareMint: tokenMint,
              remarks: `A player accepted your dare ${tokenMint}.`,
            });

            // Notification to player: You accepted the dare
            await notificationService.createNotification({
              wallet: playerPublicKey,
              type: "TOKENIZED_DARE_ACCEPTED_PLAYER",
              dareMint: tokenMint,
              remarks: `You accepted dare ${tokenMint}.`,
            });

            console.log("[ACCEPT-SUBMIT] Notifications sent:", {
              creator: dare.creator,
              player: playerPublicKey,
            });
          }
        } catch (notificationError) {
          // Log error but don't fail the request
          console.error(
            "[ACCEPT-SUBMIT] Failed to send notifications:",
            notificationError
          );
        }
      }

      res.json({
        success: true,
        signature,
        message: transactionSuccess
          ? "Dare accepted successfully"
          : "Transaction submitted but failed on-chain",
        transactionStatus: transactionSuccess ? "confirmed" : "failed",
        analyticsLogged,
        rateLimit: {
          remaining: rateLimit.remaining,
          resetAt: new Date(rateLimit.resetAt).toISOString(),
        },
      });
    } catch (error) {
      console.error("[ACCEPT-SUBMIT] Error submitting transaction:", error);
      res.status(500).json({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to submit transaction",
      });
    }
  }
);

// ----------------------------- TOKENLESS DARE ENDPOINTS ------------------------------

// Create tokenless dare endpoint
router.post(
  "/tokenless",
  authenticatePrivyToken,
  validateRequest,
  async (req: Request, res: Response) => {
    console.log("[CREATE-TOKENLESS] incoming request", {
      creatorPublicKey: req.body.creatorPublicKey,
      payoutSol: req.body.payoutSol,
      openDurationHours: req.body.openDurationHours,
      ipfsCid: req.body.ipfsCid?.slice(0, 10) + "...",
      isStreamOnly: req.body.isStreamOnly || false,
    });
    try {
      // Security check: Users can only create tokenless dares for themselves
      const isAuthorized = isUserEmbeddedWallet(req, req.body.creatorPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${req.body.creatorPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
      }

      const creationService = createDareTokenlessCreationService();

      const request: CreateDareTokenlessRequest = {
        creatorPublicKey: req.body.creatorPublicKey,
        ipfsCid: req.body.ipfsCid,
        payoutSol: req.body.payoutSol,
        openDurationHours: req.body.openDurationHours,
        isStreamOnly: req.body.isStreamOnly || false,
      };

      const response = await creationService.createDareTokenlessTransaction(
        request
      );
      if (!response.success) {
        return res.status(400).json({ error: response.error });
      }
      console.log("[CREATE-TOKENLESS] tx builder response", {
        success: response.success,
        dareStateAddress: response.dareStateAddress,
      });
      res.json(response);
    } catch (error) {
      if (error instanceof ValidationError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Error creating tokenless dare transaction:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Accept tokenless dare endpoint
const validateTokenlessAcceptRequest = (
  req: Request,
  res: Response,
  next: Function
) => {
  const { playerPublicKey, dareStatePublicKey } = req.body;

  // Validate player public key
  if (!playerPublicKey || typeof playerPublicKey !== "string") {
    return res.status(400).json({ error: "Invalid player public key" });
  }
  try {
    new PublicKey(playerPublicKey);
  } catch {
    return res.status(400).json({ error: "Invalid player public key format" });
  }

  // Validate dare state public key
  if (!dareStatePublicKey || typeof dareStatePublicKey !== "string") {
    return res.status(400).json({ error: "Invalid dare state public key" });
  }
  try {
    new PublicKey(dareStatePublicKey);
  } catch {
    return res
      .status(400)
      .json({ error: "Invalid dare state public key format" });
  }

  next();
};

router.post(
  "/tokenless/accept",
  authenticatePrivyToken,
  validateTokenlessAcceptRequest,
  async (req: Request, res: Response) => {
    console.log("[ACCEPT-TOKENLESS] incoming request", {
      playerPublicKey: req.body.playerPublicKey,
      dareStatePublicKey: req.body.dareStatePublicKey,
    });
    try {
      // Security check: Users can only accept tokenless dares for themselves
      const isAuthorized = isUserEmbeddedWallet(req, req.body.playerPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${req.body.playerPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
      }

      const acceptService = createDareTokenlessAcceptService();

      const request: AcceptDareTokenlessRequest = {
        playerPublicKey: req.body.playerPublicKey,
        dareStatePublicKey: req.body.dareStatePublicKey,
      };

      const response = await acceptService.acceptDareTokenless(request);
      if (!response.success) {
        return res.status(400).json({ error: response.error });
      }
      console.log("[ACCEPT-TOKENLESS] success", {
        dareStateAddress: response.dareStateAddress,
      });
      res.json(response);
    } catch (error) {
      if (error instanceof ValidationError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("Error accepting tokenless dare:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// Submit player-signed tokenless accept transaction (backend pays fee and submits)
router.post(
  "/tokenless/accept/submit",
  authenticatePrivyToken,
  async (req: Request, res: Response) => {
    try {
      const { signedTransaction, dareStatePublicKey, playerPublicKey } =
        req.body;

      // Validate required fields
      if (!signedTransaction) {
        return res.status(400).json({
          success: false,
          error: "signedTransaction is required",
        });
      }

      if (!dareStatePublicKey) {
        return res.status(400).json({
          success: false,
          error: "dareStatePublicKey is required",
        });
      }

      if (!playerPublicKey) {
        return res.status(400).json({
          success: false,
          error: "playerPublicKey is required",
        });
      }

      // Security check: Users can only submit tokenless accept transactions for themselves
      const isAuthorized = isUserEmbeddedWallet(req, playerPublicKey);

      if (!isAuthorized) {
        console.warn(
          `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user?.id || "unknown"
          } tried to access wallet ${playerPublicKey}`
        );
        res.status(401).json({
          success: false,
          error: "Unauthorized wallet",
        });
        return;
      }

      // Check rate limit
      const rateLimit = checkRateLimit(playerPublicKey);
      if (!rateLimit.allowed) {
        const hoursRemaining = Math.ceil(
          (rateLimit.resetAt - Date.now()) / (1000 * 60 * 60)
        );
        return res.status(429).json({
          success: false,
          error: `Rate limit exceeded. You can make ${process.env.GASLESS_RATE_LIMIT_MAX || "10"
            } gasless accepts per ${process.env.GASLESS_RATE_LIMIT_WINDOW_HOURS || "24"
            } hours. Try again in ${hoursRemaining} hours.`,
          remaining: rateLimit.remaining,
          resetAt: new Date(rateLimit.resetAt).toISOString(),
        });
      }

      // Deserialize player-signed transaction
      const transaction = Transaction.from(
        Buffer.from(signedTransaction, "base64")
      );

      // Backend adds its signature as fee payer
      transaction.partialSign(serviceWallet);

      // Submit to Solana network
      const signature = await connection.sendRawTransaction(
        transaction.serialize()
      );

      // Wait for confirmation and check status
      const confirmation = await connection.confirmTransaction(
        signature,
        "confirmed"
      );
      const transactionSuccess = confirmation.value.err === null;

      // Log gasless transaction analytics
      let analyticsLogged = false;
      try {
        await prisma.gaslessTransaction.create({
          data: {
            playerWallet: playerPublicKey,
            transactionType: "tokenless_accept",
            signature: signature,
            dareMint: null,
            dareState: dareStatePublicKey,
            feePaid: 5000n, // typical Solana transaction fee in lamports
            status: transactionSuccess ? "confirmed" : "failed",
          },
        });
        analyticsLogged = true;
      } catch (dbError) {
        console.error(
          "[TOKENLESS-ACCEPT-SUBMIT] Failed to log analytics:",
          dbError
        );
        // Continue - don't fail the request if analytics logging fails
      }

      console.log("[TOKENLESS-ACCEPT-SUBMIT] Transaction processed:", {
        signature,
        dareStatePublicKey,
        playerPublicKey,
        transactionSuccess,
        analyticsLogged,
        remaining: rateLimit.remaining,
      });

      // Send notifications if transaction was successful
      if (transactionSuccess) {
        try {
          const notificationService = new NotificationService();

          // For tokenless dares, fetch the dare using dareStatePublicKey as the mint
          const dare = await prisma.dare.findUnique({
            where: { mint: dareStatePublicKey },
            select: { creator: true },
          });

          if (dare) {
            // Notification to creator: Someone accepted your tokenless dare
            await notificationService.createNotification({
              wallet: dare.creator,
              type: "TOKENLESS_DARE_ACCEPTED_CREATOR",
              dareMint: dareStatePublicKey,
              remarks: `A player accepted your dare ${dareStatePublicKey}`,
            });

            // Notification to player: You accepted the tokenless dare
            await notificationService.createNotification({
              wallet: playerPublicKey,
              type: "TOKENLESS_DARE_ACCEPTED_PLAYER",
              dareMint: dareStatePublicKey,
              remarks: `You accepted the dare ${dareStatePublicKey}`,
            });

            console.log("[TOKENLESS-ACCEPT-SUBMIT] Notifications sent:", {
              creator: dare.creator,
              player: playerPublicKey,
            });
          }
        } catch (notificationError) {
          // Log error but don't fail the request
          console.error(
            "[TOKENLESS-ACCEPT-SUBMIT] Failed to send notifications:",
            notificationError
          );
        }
      }

      res.json({
        success: true,
        signature,
        message: transactionSuccess
          ? "Tokenless dare accepted successfully"
          : "Transaction submitted but failed on-chain",
        transactionStatus: transactionSuccess ? "confirmed" : "failed",
        analyticsLogged,
        rateLimit: {
          remaining: rateLimit.remaining,
          resetAt: new Date(rateLimit.resetAt).toISOString(),
        },
      });
    } catch (error) {
      console.error(
        "[TOKENLESS-ACCEPT-SUBMIT] Error submitting transaction:",
        error
      );
      res.status(500).json({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to submit transaction",
      });
    }
  }
);

// ----------------------------- FEATURED DARE ENDPOINT ------------------------------

/**
 * POST /api/featured/:dareMint
 * Update featured status of a dare
 * Body: { isFeatured: boolean }
 */
router.post("/featured/:dareMint", adminAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const { dareMint } = req.params;
    const { isFeatured } = req.body;

    // Validate dareMint parameter
    if (!dareMint) {
      return res.status(400).json({
        success: false,
        error: "dareMint parameter is required",
      });
    }

    // Validate dareMint format (should be a valid Solana public key)
    try {
      new PublicKey(dareMint);
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid dareMint format",
      });
    }

    // Validate isFeatured field
    if (typeof isFeatured !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "isFeatured must be a boolean value",
      });
    }

    // Check if dare exists in database
    const existingDare = await prisma.dare.findUnique({
      where: { mint: dareMint },
    });

    if (!existingDare) {
      return res.status(404).json({
        success: false,
        error: "Dare not found",
      });
    }

    // Update isFeatured status
    const updatedDare = await prisma.dare.update({
      where: { mint: dareMint },
      data: { isFeatured },
      select: {
        mint: true,
        isFeatured: true,
        isTokenless: true,
        status: true,
        tradeStatus: true,
      },
    });

    console.log("[FEATURED] Dare featured status updated:", {
      dareMint,
      isFeatured,
      isTokenless: updatedDare.isTokenless,
    });

    res.json({
      success: true,
      dare: updatedDare,
    });
  } catch (error) {
    console.error("[FEATURED] Error updating featured status:", error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Internal server error",
    });
  }
});

// ----------------------------- DISABLED DARE ENDPOINT ------------------------------

/**
 * POST /api/disabled/:dareMint
 * Update disabled status of a dare
 * Body: { isDisabled: boolean }
 */
router.post("/disabled/:dareMint", adminAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const { dareMint } = req.params;
    const { isDisabled } = req.body;

    // Validate dareMint parameter
    if (!dareMint) {
      return res.status(400).json({
        success: false,
        error: "dareMint parameter is required",
      });
    }

    // Validate dareMint format (should be a valid Solana public key)
    try {
      new PublicKey(dareMint);
    } catch {
      return res.status(400).json({
        success: false,
        error: "Invalid dareMint format",
      });
    }

    // Validate isDisabled field
    if (typeof isDisabled !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "isDisabled must be a boolean value",
      });
    }

    // Check if dare exists in database
    const existingDare = await prisma.dare.findUnique({
      where: { mint: dareMint },
    });

    if (!existingDare) {
      return res.status(404).json({
        success: false,
        error: "Dare not found",
      });
    }

    // Update isDisabled status
    const updatedDare = await prisma.dare.update({
      where: { mint: dareMint },
      data: { isDisabled },
      select: {
        mint: true,
        isDisabled: true,
        isTokenless: true,
        status: true,
        tradeStatus: true,
      },
    });

    console.log("[DISABLED] Dare disabled status updated:", {
      dareMint,
      isDisabled,
      isTokenless: updatedDare.isTokenless,
    });

    res.json({
      success: true,
      dare: updatedDare,
    });
  } catch (error) {
    console.error("[DISABLED] Error updating disabled status:", error);
    res.status(500).json({
      success: false,
      error: error instanceof Error ? error.message : "Internal server error",
    });
  }
});

export default router;
