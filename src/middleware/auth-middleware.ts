/**
 * Privy Authentication Middleware
 *
 * Verifies identity tokens issued by Privy using the @privy-io/node SDK.
 * Fetches full user data including linked accounts from Privy's API.
 *
 * Usage:
 *   import { authenticatePrivyToken } from '../middleware/auth-middleware';
 *   router.get('/protected', authenticatePrivyToken, (req, res) => {
 *     const userId = req.user?.id;
 *     const wallets = req.user?.linkedAccounts.filter(a => a.type === 'wallet');
 *     // ... route logic
 *   });
 */

import { Request, Response, NextFunction } from "express";
import { getPrivyClient } from "../lib/privy-client";

/**
 * Authentication middleware that verifies Privy identity tokens
 *
 * Extracts identity token from multiple sources:
 * 1. Authorization: Bearer <token> header
 * 2. privy-id-token cookie
 * 3. privy-id-token custom header
 *
 * Uses Privy SDK to verify token and fetch full user data.
 * Attaches complete User object to req.user.
 *
 * @param req - Express request object
 * @param res - Express response object
 * @param next - Express next function
 * @returns 401 for auth failures, calls next() on success
 */
export const authenticatePrivyToken = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // 1. Get Privy client instance
    const privy = getPrivyClient();

    // 2. Extract identity token from multiple sources
    let idToken: string | undefined;

    // Try Authorization header first (Bearer token)
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      idToken = authHeader.replace("Bearer ", "");
    }

    // Fallback to privy-id-token cookie
    if (!idToken && req.cookies?.["privy-id-token"]) {
      idToken = req.cookies["privy-id-token"];
    }

    // Fallback to custom header
    if (!idToken && req.headers["privy-id-token"]) {
      idToken = req.headers["privy-id-token"] as string;
    }

    // 3. Validate token exists
    if (!idToken) {
      res.status(401).json({
        success: false,
        error: "No identity token provided",
        code: "NO_TOKEN",
      });
      return;
    }

    // 4. Verify token and fetch user data from Privy
    try {
      const user = await privy.users().get({ id_token: idToken });

      // 5. Attach full user object to req.user
      req.user = user;

      console.log(
        `[AUTH] Authenticated user: ${user.id} (${user.linked_accounts.length} linked accounts)`
      );

      // 6. Continue to route handler
      next();
    } catch (error: any) {
      // 7. Handle Privy SDK errors
      console.warn(`[AUTH] Invalid identity token: ${error.message}`);

      // Check for specific error types
      if (error.message?.includes("expired")) {
        res.status(401).json({
          success: false,
          error: "Identity token has expired",
          code: "TOKEN_EXPIRED",
        });
        return;
      }

      if (error.message?.includes("invalid")) {
        res.status(401).json({
          success: false,
          error: "Invalid identity token",
          code: "INVALID_TOKEN",
        });
        return;
      }

      // Generic token verification failure
      res.status(401).json({
        success: false,
        error: "Identity token verification failed",
        code: "VERIFICATION_FAILED",
      });
      return;
    }
  } catch (error) {
    // 8. Handle configuration errors (missing env vars)
    console.error("[AUTH] Authentication configuration error:", error);
    res.status(500).json({
      success: false,
      error: "Authentication not configured",
      code: "CONFIG_ERROR",
    });
    return;
  }
};
