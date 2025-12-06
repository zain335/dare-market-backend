import Pusher from 'pusher';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Pusher Service with auto-retry and circuit breaker
 */
class PusherService {
  private static instance: PusherService;
  private pusher: Pusher | null = null;
  private isEnabled: boolean = false;

  // Circuit breaker
  private failureCount: number = 0;
  private lastFailureTime: number = 0;
  private circuitOpen: boolean = false;

  private constructor() {
    this.initialize();
  }

  public static getInstance(): PusherService {
    if (!PusherService.instance) {
      PusherService.instance = new PusherService();
    }
    return PusherService.instance;
  }

  private initialize(): void {
    const appId = process.env.PUSHER_APP_ID;
    const key = process.env.PUSHER_KEY;
    const secret = process.env.PUSHER_SECRET;
    const cluster = process.env.PUSHER_CLUSTER || 'us2';

    if (!appId || !key || !secret) {
      console.warn('[Pusher] Not configured');
      this.isEnabled = false;
      return;
    }

    try {
      this.pusher = new Pusher({
        appId,
        key,
        secret,
        cluster,
        useTLS: true,
      });
      this.isEnabled = true;
    } catch (error) {
      console.error('[Pusher] Init failed:', error);
      this.isEnabled = false;
    }
  }

  public isConfigured(): boolean {
    return this.isEnabled && this.pusher !== null;
  }

  // Check circuit breaker
  private checkCircuit(): boolean {
    const now = Date.now();

    // Auto-close circuit after 60s
    if (this.circuitOpen && now - this.lastFailureTime > 60000) {
      this.circuitOpen = false;
      this.failureCount = 0;
    }

    // Open circuit after 5 failures in 2 minutes
    if (this.failureCount >= 5 && now - this.lastFailureTime < 120000) {
      this.circuitOpen = true;
      return false;
    }

    // Reset if window passed
    if (now - this.lastFailureTime > 120000) {
      this.failureCount = 0;
    }

    return !this.circuitOpen;
  }

  private recordFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();
  }

  private recordSuccess(): void {
    this.failureCount = 0;
  }

  // Retry with exponential backoff
  private async sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Trigger event with auto-retry
   */
  public async trigger(
    channels: string | string[],
    event: string,
    data: any
  ): Promise<void> {
    if (!this.isConfigured()) {
      console.warn('[Pusher] Not configured');
      return;
    }

    if (!this.checkCircuit()) {
      throw new Error('Circuit breaker open');
    }

    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        await this.pusher!.trigger(channels, event, data);
        this.recordSuccess();
        return;
      } catch (error) {
        lastError = error as Error;
        this.recordFailure();

        if (attempt < maxRetries) {
          const delay = Math.min(100 * Math.pow(2, attempt), 5000);
          await this.sleep(delay);
        }
      }
    }

    throw lastError || new Error('Failed to trigger event');
  }

  /**
   * Batch trigger (up to 10 events)
   */
  public async triggerBatch(
    events: Array<{ channel: string; event: string; data: any }>
  ): Promise<void> {
    if (!this.isConfigured()) {
      console.warn('[Pusher] Not configured');
      return;
    }

    if (!this.checkCircuit()) {
      throw new Error('Circuit breaker open');
    }

    try {
      const batch = events.map((e) => ({
        channel: e.channel,
        name: e.event,
        data: e.data,
      }));

      await this.pusher!.triggerBatch(batch);
      this.recordSuccess();
    } catch (error) {
      this.recordFailure();
      throw error;
    }
  }
}

export const pusherService = PusherService.getInstance();
export { PusherService };
