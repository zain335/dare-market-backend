/**
 * Simple retry with exponential backoff utility for transient operations
 */

export interface RetryBackoffOptions {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
}

export type RetryLogger = (attempt: number, error: Error) => void;

export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_BASE_DELAY_MS = 1000;

export async function retryWithBackoff<T>(
  operation: () => Promise<T>,
  maxRetries: number = DEFAULT_MAX_RETRIES,
  baseDelayMs: number = DEFAULT_BASE_DELAY_MS,
  onRetry?: RetryLogger
): Promise<T> {
  let attempt = 0;
  // First try immediately, then backoff for subsequent attempts
  // Attempts = maxRetries + 1 total tries
  // attempt 0..maxRetries
  // delay grows as baseDelayMs * 2^attempt
  // Jitter could be added if needed
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      return await operation();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (attempt >= maxRetries) {
        throw error;
      }
      if (onRetry) {
        onRetry(attempt, error);
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt += 1;
    }
  }
}


