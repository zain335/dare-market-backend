/**
 * Test Notification Script
 * 
 * Sends a test notification to a specific wallet via Pusher.
 * 
 * Usage:
 *   ts-node scripts/test-notification.ts [wallet]
 * 
 * Example:
 *   ts-node scripts/test-notification.ts BpauAN6WiPrNMeXvf8qxHs5UPwvfq5JHD7XpVRCrAomk
 */

import { pusherService } from "../src/services/pusher-service";
import { PUSHER_CHANNELS, PUSHER_EVENTS, NotificationEvent } from "../src/types/pusher-events";
import dotenv from "dotenv";

// Load environment variables
dotenv.config();

/**
 * Send a test notification to a wallet
 * @param wallet - The wallet address to send notification to
 */
async function sendTestNotification(wallet: string): Promise<void> {
  console.log("\n=== Test Notification Script ===\n");
  console.log(`Target Wallet: ${wallet}\n`);

  try {
    // Check if Pusher is configured
    if (!pusherService.isConfigured()) {
      console.error("❌ Pusher is not configured");
      console.error("   Please ensure PUSHER_APP_ID, PUSHER_KEY, and PUSHER_SECRET are set in .env");
      process.exit(1);
    }

    console.log("✅ Pusher is configured");

    // Create test notification event
    const notification: NotificationEvent = {
      id: `test-${Date.now()}`,
      wallet,
      type: "test_notification",
      dareMint: null,
      remarks: "This is a test notification sent from the backend test script.",
      createdAt: new Date().toISOString(),
      isRead: false,
    };

    // Get the wallet channel name
    const channel = PUSHER_CHANNELS.walletChannel(wallet);
    const event = PUSHER_EVENTS.NOTIFICATION;

    console.log(`\n📡 Sending notification...`);
    console.log(`   Channel: ${channel}`);
    console.log(`   Event: ${event}`);
    console.log(`   Data:`, JSON.stringify(notification, null, 2));

    // Send the notification
    await pusherService.trigger(channel, event, notification);

    console.log("\n✅ Notification sent successfully!");
    console.log("\nThe notification should now appear in the frontend for this wallet.");
    console.log("\n" + "=".repeat(50) + "\n");
  } catch (error) {
    console.error("\n❌ Error sending notification:", error);
    if (error instanceof Error) {
      console.error(`   ${error.message}`);
    }
    process.exit(1);
  }
}

// Main execution
const wallet = process.argv[2] || "BpauAN6WiPrNMeXvf8qxHs5UPwvfq5JHD7XpVRCrAomk";

sendTestNotification(wallet);

