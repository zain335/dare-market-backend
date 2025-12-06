/**
 * Express type extensions for authentication
 * Extends the Express Request interface to include user property
 */

import type { User } from "@privy-io/node";

declare global {
  namespace Express {
    interface Request {
      /**
       * Full Privy User object fetched from identity token
       * Contains user ID, linked accounts (wallets, emails, etc.), and metadata
       */
      user?: User;
    }
  }
}

export {};
