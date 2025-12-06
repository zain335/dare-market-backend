/**
 * Type definitions for Pusher events
 *
 * This file contains TypeScript interfaces for Pusher events
 * used throughout the application.
 */

// ============================================
// Live Stream Events
// ============================================

export interface StreamStartedEvent {
  dareMint: string;
  muxId: string;
  playbackId: string;
  playbackUrl: string;
  playerWallet: string;
  timestamp: number;
}

export interface StreamEndedEvent {
  dareMint: string;
  muxId: string;
  playerWallet: string;
  timestamp: number;
}

export interface StreamStatusChangeEvent {
  dareMint: string;
  muxId: string;
  status:
    | "idle"
    | "active"
    | "connected"
    | "disconnected"
    | "recording"
    | "disabled";
  playerWallet: string | null; // Wallet address for precise stream matching
  timestamp: number;
}

export interface StreamAssetReadyEvent {
  dareMint: string;
  muxId: string;
  assetId: string;
  assetPlaybackId: string;
  duration: number;
  playerWallet: string | null; // Wallet address for precise stream matching
  timestamp: number;
}

// ============================================
// Chat Events
// ============================================

export interface ChatMessageEvent {
  id: string;
  dareMint: string | null;
  sender: string;
  message: string;
  createdAt: string;
  profile?: {
    username: string | null;
    displayName: string | null;
  } | null;
}

// ============================================
// Notification Events
// ============================================

export interface NotificationEvent {
  id: string;
  wallet: string;
  type: string;
  dareMint: string | null;
  remarks: string | null;
  createdAt: string;
  isRead: boolean;
}

// ============================================
// Admin Events
// ============================================

export interface NewDareCreatedEvent {
  tokenMint: string;
  creator: string;
  dareStatus: string;
  tradeStatus: string;
  payout: string;
  openTimestamp: number;
  openDuration: number;
  isBlocked: boolean;
  isTokenless: boolean;
  submitters: (string | null)[];
  ipfsCid: string;
  isExpired: boolean;
  isFeatured: boolean;
  isDisabled: boolean;
  isAiRejected: boolean;
  hasActiveStream: boolean;
  streams: any[];
  submissions: any[];
  createdAt: string | null;
}

// ============================================
// Unified Dare Update Event (Single Event Pattern)
// ============================================

export type DareUpdateEvent =
  | { type: "stream-started"; data: StreamStartedEvent }
  | { type: "stream-status-change"; data: StreamStatusChangeEvent }
  | { type: "stream-ended"; data: StreamEndedEvent }
  | { type: "stream-asset-ready"; data: StreamAssetReadyEvent };

// ============================================
// Channel Names
// ============================================

/**
 * Standard channel names used throughout the application
 */
export const PUSHER_CHANNELS = {
  // Dynamic channel name generator for dare-specific updates
  dareChannel: (dareId: string) => `dare-${dareId}`,
  // Dynamic channel name generator for wallet-specific notifications
  walletChannel: (wallet: string) => `wallet-${wallet}`,
  // Admin channel for admin panel notifications
  adminChannel: 'admin-panel',
} as const;

// ============================================
// Event Names
// ============================================

/**
 * Event names used throughout the application
 */
export const PUSHER_EVENTS = {
  // Unified dare update event
  DARE_UPDATE: "dare-update",
  // Chat message event
  CHAT_MESSAGE: 'chat-message',
  // Notification event
  NOTIFICATION: 'notification',
  // New dare created event (admin channel)
  NEW_DARE_CREATED: 'new-dare-created',
} as const;
