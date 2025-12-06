/**
 * Wallet Validation Utilities
 *
 * Reusable functions for validating wallet ownership against authenticated
 * user's embedded Privy wallets. Can be used in middleware, route handlers,
 * services, or any other part of the application.
 */

import { Request } from "express";

/**
 * Checks if a wallet address belongs to the authenticated user's
 * embedded Privy wallets on Solana chain
 *
 * @param req - Express request object with req.user from authenticatePrivyToken
 * @param walletAddress - Wallet address to validate
 * @returns true if wallet is user's embedded Privy Solana wallet, false otherwise
 *
 * @example
 * // In a route handler
 * if (!isUserEmbeddedWallet(req, walletAddress)) {
 *   return res.status(401).json({ error: 'Unauthorized wallet' });
 * }
 *
 * @example
 * // In a service
 * const isAuthorized = isUserEmbeddedWallet(req, req.body.wallet);
 * if (!isAuthorized) {
 *   throw new Error('Wallet not authorized');
 * }
 */
export function isUserEmbeddedWallet(
  req: Request,
  walletAddress: string
): boolean {
  // Check if user is authenticated
  if (!req.user || !req.user.linked_accounts) {
    return false;
  }

  // Normalize wallet address for comparison (case-insensitive)
  const normalizedAddress = walletAddress.toLowerCase();

  // Filter for embedded Privy Solana wallets
  const embeddedSolanaWallets = req.user.linked_accounts.filter((account) => {
    // Type guard to ensure account is a wallet
    if (account.type !== "wallet") {
      return false;
    }

    const walletAccount = account as any;

    return (
      walletAccount.chain_type === "solana" &&
      walletAccount.wallet_client === "privy" &&
      walletAccount.connector_type === "embedded"
    );
  });

  // Check if wallet address matches any embedded wallet
  return embeddedSolanaWallets.some((account: any) => {
    return account.address && account.address.toLowerCase() === normalizedAddress;
  });
}

/**
 * Gets the full wallet account object for a given wallet address
 * if it belongs to the authenticated user's embedded Privy wallets
 *
 * @param req - Express request object with req.user from authenticatePrivyToken
 * @param walletAddress - Wallet address to find
 * @returns Wallet account object if found, null otherwise
 *
 * @example
 * // Get full wallet details
 * const wallet = getUserEmbeddedWallet(req, walletAddress);
 * if (!wallet) {
 *   return res.status(401).json({ error: 'Wallet not found' });
 * }
 * console.log(wallet.verified_at, wallet.wallet_index);
 */
export function getUserEmbeddedWallet(
  req: Request,
  walletAddress: string
): any | null {
  // Check if user is authenticated
  if (!req.user || !req.user.linked_accounts) {
    return null;
  }

  // Normalize wallet address for comparison (case-insensitive)
  const normalizedAddress = walletAddress.toLowerCase();

  // Filter for embedded Privy Solana wallets
  const embeddedSolanaWallets = req.user.linked_accounts.filter((account) => {
    // Type guard to ensure account is a wallet
    if (account.type !== "wallet") {
      return false;
    }

    const walletAccount = account as any;

    return (
      walletAccount.chain_type === "solana" &&
      walletAccount.wallet_client === "privy" &&
      walletAccount.connector_type === "embedded"
    );
  });

  // Find and return the matching wallet account
  const matchingWallet = embeddedSolanaWallets.find((account: any) => {
    return account.address && account.address.toLowerCase() === normalizedAddress;
  });

  return matchingWallet || null;
}

/**
 * Gets all embedded Privy Solana wallet addresses for the authenticated user
 *
 * @param req - Express request object with req.user from authenticatePrivyToken
 * @returns Array of wallet addresses (empty array if not authenticated)
 *
 * @example
 * // Get all user's embedded wallets
 * const userWallets = getUserEmbeddedWallets(req);
 * console.log(`User has ${userWallets.length} embedded wallets`);
 */
export function getUserEmbeddedWallets(req: Request): string[] {
  // Check if user is authenticated
  if (!req.user || !req.user.linked_accounts) {
    return [];
  }

  // Filter for embedded Privy Solana wallets
  const embeddedSolanaWallets = req.user.linked_accounts.filter((account) => {
    // Type guard to ensure account is a wallet
    if (account.type !== "wallet") {
      return false;
    }

    const walletAccount = account as any;

    return (
      walletAccount.chain_type === "solana" &&
      walletAccount.wallet_client === "privy" &&
      walletAccount.connector_type === "embedded"
    );
  });

  // Extract addresses
  return embeddedSolanaWallets
    .map((account: any) => account.address)
    .filter((address): address is string => Boolean(address));
}