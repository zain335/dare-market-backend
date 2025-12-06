export interface LeaderboardRequest {
  category: "completed" | "created" | "earnings";
  time: "all-time" | "weekly" | "monthly";
  limit?: number;
}

export interface LeaderboardEntry {
  rank: number;
  wallet: string;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  score: number;
  earnings?: string; // Only present for earnings category, in lamports as string
  totalPayout?: string; // Only present for created category, total payout of all created dares in lamports as string
}

export interface LeaderboardResponse {
  success: boolean;
  data?: LeaderboardEntry[];
  category?: string;
  timeframe?: string;
  error?: string;
}

export interface LeaderboardStats {
  wallet: string;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  count: number;
  totalEarnings?: bigint;
  totalPayout?: bigint; // Total payout of created dares
}
