import { prisma } from "../db/prisma-client";
import { PusherService } from "./pusher-service";
import {
  PUSHER_CHANNELS,
  PUSHER_EVENTS,
  NotificationEvent,
} from "../types/pusher-events";

/**
 * NotificationService handles all notification-related database operations
 */
export class NotificationService {
  private pusherService: PusherService;

  constructor() {
    this.pusherService = PusherService.getInstance();
  }
  /**
   * Create a new notification
   * @param notificationData - Notification object containing wallet, type, dareMint, and remarks
   * @param config - Configuration object with pushEvent flag (default: { pushEvent: true })
   * @returns Created notification or error
   */
  async createNotification(
    notificationData: {
      wallet: string;
      type: string;
      dareMint?: string | null;
      remarks?: string | null;
    },
    config: { pushEvent?: boolean } = { pushEvent: true }
  ): Promise<{ success: boolean; notification?: any; error?: string }> {
    try {
      const { wallet, type, dareMint, remarks } = notificationData;
      const { pushEvent = true } = config;

      const notification = await prisma.notification.create({
        data: {
          wallet,
          type: type as any,
          dareMint: dareMint || null,
          remarks: remarks || null,
          isRead: false,
        },
      });

      // Trigger Pusher event if enabled and Pusher is configured
      if (pushEvent && this.pusherService.isConfigured()) {
        const notificationEvent: NotificationEvent = {
          id: notification.id,
          wallet: notification.wallet,
          type: notification.type,
          dareMint: notification.dareMint,
          remarks: notification.remarks,
          createdAt: notification.createdAt.toISOString(),
          isRead: notification.isRead,
        };

        // Fire-and-forget pattern: send event asynchronously without blocking response
        this.pusherService
          .trigger(
            PUSHER_CHANNELS.walletChannel(wallet),
            PUSHER_EVENTS.NOTIFICATION,
            notificationEvent
          )
          .catch((error) => {
            console.error(
              `[NotificationService] Failed to send Pusher event for notification ${notification.id}:`,
              error
            );
          });
        console.log({
          Channel: PUSHER_CHANNELS.walletChannel(wallet),
          Event: PUSHER_EVENTS.NOTIFICATION,
          notificationEvent,
        });
      }

      return { success: true, notification };
    } catch (error) {
      console.error(
        "[NotificationService] Failed to create notification:",
        error
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Update notification read status
   * @param notificationId - Notification ID
   * @param isRead - Read status (true or false)
   * @returns Updated notification or error
   */
  async updateReadStatus(
    notificationId: string,
    isRead: boolean
  ): Promise<{ success: boolean; notification?: any; error?: string }> {
    try {
      const updateData: any = {
        isRead,
      };

      // If marking as read, set readAt timestamp
      if (isRead) {
        updateData.readAt = new Date();
      } else {
        // If marking as unread, clear readAt
        updateData.readAt = null;
      }

      const notification = await prisma.notification.update({
        where: { id: notificationId },
        data: updateData,
      });

      return { success: true, notification };
    } catch (error) {
      console.error(
        "[NotificationService] Failed to update notification:",
        error
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Mark all notifications as read for a wallet
   * @param wallet - Wallet address
   * @returns Count of updated notifications or error
   */
  async markAllAsRead(
    wallet: string
  ): Promise<{ success: boolean; count?: number; error?: string }> {
    try {
      const result = await prisma.notification.updateMany({
        where: {
          wallet,
          isRead: false, // Only update unread notifications
        },
        data: {
          isRead: true,
          readAt: new Date(),
        },
      });

      return { success: true, count: result.count };
    } catch (error) {
      console.error("[NotificationService] Failed to mark all as read:", error);
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /**
   * Get notifications for a wallet with filters and pagination
   * @param wallet - Wallet address
   * @param type - Optional notification type filter
   * @param isRead - Optional read status filter
   * @param page - Page number (default: 1)
   * @param limit - Items per page (default: 20, max: 100)
   * @returns Paginated notifications
   */
  async getNotifications(
    wallet: string,
    options: {
      type?: string;
      isRead?: boolean;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<{
    success: boolean;
    data?: any[];
    pagination?: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasMore: boolean;
    };
    error?: string;
  }> {
    try {
      const page = Math.max(1, options.page || 1);
      const limit = Math.min(100, Math.max(1, options.limit || 20));
      const skip = (page - 1) * limit;

      // Build where clause
      const where: any = {
        wallet,
      };

      if (options.type !== undefined) {
        where.type = options.type;
      }

      if (options.isRead !== undefined) {
        where.isRead = options.isRead;
      }

      // Get total count
      const total = await prisma.notification.count({ where });

      // Fetch notifications
      const notifications = await prisma.notification.findMany({
        where,
        orderBy: {
          createdAt: "desc",
        },
        skip,
        take: limit,
      });

      const totalPages = Math.ceil(total / limit);

      return {
        success: true,
        data: notifications,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasMore: page < totalPages,
        },
      };
    } catch (error) {
      console.error(
        "[NotificationService] Failed to get notifications:",
        error
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
