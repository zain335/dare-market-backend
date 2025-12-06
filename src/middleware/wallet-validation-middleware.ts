/**
 * Wallet Validation Middleware
 *
 * Validates that the wallet address from req.params.wallet OR req.query.wallet
 * belongs to the authenticated user's embedded Privy wallets on Solana chain.
 *
 * Prerequisites:
 * - Must be used AFTER authenticatePrivyToken middleware
 * - Route must have :wallet parameter OR ?wallet query parameter
 *
 * Usage:
 *   import { validateWalletOwnership } from '../middleware/wallet-validation-middleware';
 *
 *   // With route parameter
 *   router.get('/profile/:wallet', authenticatePrivyToken, validateWalletOwnership, (req, res) => {
 *     const { wallet } = req.params;
 *     // wallet is guaranteed to be user's embedded Privy wallet
 *   });
 *
 *   // With query parameter
 *   router.get('/balance', authenticatePrivyToken, validateWalletOwnership, (req, res) => {
 *     const { wallet } = req.query;
 *     // wallet is guaranteed to be user's embedded Privy wallet
 *   });
 */

import { Request, Response, NextFunction } from "express";
import { isUserEmbeddedWallet } from "../utils/wallet-validation-utils";

/**
 * Validates that the wallet address belongs to the authenticated user's
 * embedded Privy wallets (Solana chain only)
 *
 * Checks wallet from req.params.wallet OR req.query.wallet (params has priority)
 * against user's linked_accounts where:
 * - chain_type === 'solana'
 * - wallet_client === 'privy'
 * - connector_type === 'embedded'
 *
 * @param req - Express request object (requires req.user from authenticatePrivyToken)
 * @param res - Express response object
 * @param next - Express next function
 * @returns 401 if wallet not authorized, calls next() if valid
 */
export const validateWalletOwnership = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // 1. Check if user is authenticated
  if (!req.user) {
    console.error(
      "[WALLET_VALIDATION] No authenticated user found. Make sure authenticatePrivyToken middleware runs first."
    );
    res.status(401).json({
      success: false,
      error: "Unauthorized wallet",
    });
    return;
  }

  // 2. Extract wallet address from route params or query params (params has priority)
  const wallet = req.params.wallet || (req.query.wallet as string);

  if (!wallet) {
    console.error(
      "[WALLET_VALIDATION] No wallet parameter found in request params or query"
    );
    res.status(400).json({
      success: false,
      error: "Wallet parameter required",
    });
    return;
  }

  // 3. Validate wallet ownership using utility function
  const isAuthorized = isUserEmbeddedWallet(req, wallet);

  if (!isAuthorized) {
    console.warn(
      `[WALLET_VALIDATION] Unauthorized wallet access attempt: User ${req.user.id} tried to access wallet ${wallet}`
    );
    res.status(401).json({
      success: false,
      error: "Unauthorized wallet",
    });
    return;
  }

  // 5. Wallet is authorized, proceed to route handler
  console.log(
    `[WALLET_VALIDATION] Authorized: User ${req.user.id} accessing wallet ${wallet}`
  );
  next();
};