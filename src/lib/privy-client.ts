/**
 * Privy Client Singleton
 *
 * Provides a single instance of the PrivyClient for identity token verification.
 * The client is lazily initialized on first use.
 *
 * Usage:
 *   import { getPrivyClient } from '../lib/privy-client';
 *   const privy = getPrivyClient();
 *   const user = await privy.users().get({ id_token: idToken });
 */

import { PrivyClient } from "@privy-io/node";

let privyClientInstance: PrivyClient | null = null;

/**
 * Gets the singleton Privy client instance
 *
 * @returns PrivyClient instance
 * @throws Error if PRIVY_APP_ID or PRIVY_APP_SECRET is not configured
 */
export function getPrivyClient(): PrivyClient {
  if (!privyClientInstance) {
    const appId = process.env.PRIVY_APP_ID;
    const appSecret = process.env.PRIVY_APP_SECRET;

    if (!appId || !appSecret) {
      throw new Error(
        "PRIVY_APP_ID and PRIVY_APP_SECRET must be configured in environment variables"
      );
    }

    console.log("[PrivyClient] Initializing Privy SDK client");
    privyClientInstance = new PrivyClient({
      appId,
      appSecret,
    });
  }

  return privyClientInstance;
}

/**
 * Resets the Privy client instance (useful for testing)
 */
export function resetPrivyClient(): void {
  privyClientInstance = null;
}
