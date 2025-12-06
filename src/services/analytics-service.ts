import { BetaAnalyticsDataClient } from "@google-analytics/data";
import fs from "fs";
import path from "path";

interface VisitorStats {
    totalVisitors: number;
    pageViews: number;
    averageSessionDuration: number;
    bounceRate: number;
}

interface DailyVisitorData {
    date: string;
    visitors: number;
    pageViews: number;
}

interface AnalyticsOverview {
    currentVisitors: number;
    stats: VisitorStats;
    dailyVisitors: DailyVisitorData[];
}

class AnalyticsService {
    private client: BetaAnalyticsDataClient | null = null;
    private propertyId: string;

    constructor() {
        this.propertyId = process.env.GA4_PROPERTY_ID || "";

        if (!this.propertyId) {
            console.warn("[Analytics] GA4_PROPERTY_ID not configured");
            return;
        }

        try {
            // Load service account credentials
            const keyPath = process.env.GA4_SERVICE_ACCOUNT_KEY_PATH;

            if (!keyPath) {
                console.warn("[Analytics] GA4_SERVICE_ACCOUNT_KEY_PATH not configured");
                return;
            }

            // Check if file exists
            const fullPath = path.resolve(keyPath);
            if (!fs.existsSync(fullPath)) {
                console.error(`[Analytics] Service account key file not found: ${fullPath}`);
                return;
            }

            // Initialize client with service account
            this.client = new BetaAnalyticsDataClient({
                keyFilename: fullPath,
            });

            console.log("[Analytics] GA4 Analytics Service initialized successfully");
        } catch (error) {
            console.error("[Analytics] Failed to initialize GA4 client:", error);
        }
    }

    /**
     * Check if analytics service is available
     */
    isAvailable(): boolean {
        return this.client !== null && !!this.propertyId;
    }

    /**
     * Get current active visitors (last 30 minutes)
     */
    async getCurrentVisitors(): Promise<number> {
        if (!this.isAvailable()) {
            throw new Error("Analytics service not available");
        }

        try {
            const [response] = await this.client!.runRealtimeReport({
                property: `properties/${this.propertyId}`,
                metrics: [
                    {
                        name: "activeUsers",
                    },
                ],
            });

            const activeUsers = response.rows?.[0]?.metricValues?.[0]?.value || "0";
            return parseInt(activeUsers, 10);
        } catch (error) {
            console.error("[Analytics] Error fetching current visitors:", error);
            throw error;
        }
    }

    /**
     * Get daily visitor stats for the last N days
     */
    async getDailyVisitors(days: number = 30): Promise<DailyVisitorData[]> {
        if (!this.isAvailable()) {
            throw new Error("Analytics service not available");
        }

        try {
            const [response] = await this.client!.runReport({
                property: `properties/${this.propertyId}`,
                dateRanges: [
                    {
                        startDate: `${days}daysAgo`,
                        endDate: "today",
                    },
                ],
                dimensions: [
                    {
                        name: "date",
                    },
                ],
                metrics: [
                    {
                        name: "totalUsers",
                    },
                    {
                        name: "screenPageViews",
                    },
                ],
                orderBys: [
                    {
                        dimension: {
                            dimensionName: "date",
                        },
                    },
                ],
            });

            const dailyData: DailyVisitorData[] = [];

            response.rows?.forEach((row) => {
                const date = row.dimensionValues?.[0]?.value || "";
                const visitors = parseInt(row.metricValues?.[0]?.value || "0", 10);
                const pageViews = parseInt(row.metricValues?.[1]?.value || "0", 10);

                // Format date from YYYYMMDD to YYYY-MM-DD
                const formattedDate = date.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");

                dailyData.push({
                    date: formattedDate,
                    visitors,
                    pageViews,
                });
            });

            return dailyData;
        } catch (error) {
            console.error("[Analytics] Error fetching daily visitors:", error);
            throw error;
        }
    }

    /**
     * Get visitor statistics for a date range
     */
    async getVisitorStats(
        startDate: string = "30daysAgo",
        endDate: string = "today"
    ): Promise<VisitorStats> {
        if (!this.isAvailable()) {
            throw new Error("Analytics service not available");
        }

        try {
            const [response] = await this.client!.runReport({
                property: `properties/${this.propertyId}`,
                dateRanges: [
                    {
                        startDate,
                        endDate,
                    },
                ],
                metrics: [
                    {
                        name: "totalUsers",
                    },
                    {
                        name: "screenPageViews",
                    },
                    {
                        name: "averageSessionDuration",
                    },
                    {
                        name: "bounceRate",
                    },
                ],
            });

            const row = response.rows?.[0];

            return {
                totalVisitors: parseInt(row?.metricValues?.[0]?.value || "0", 10),
                pageViews: parseInt(row?.metricValues?.[1]?.value || "0", 10),
                averageSessionDuration: parseFloat(row?.metricValues?.[2]?.value || "0"),
                bounceRate: parseFloat(row?.metricValues?.[3]?.value || "0"),
            };
        } catch (error) {
            console.error("[Analytics] Error fetching visitor stats:", error);
            throw error;
        }
    }

    /**
     * Get complete analytics overview
     */
    async getOverview(days: number = 30): Promise<AnalyticsOverview> {
        if (!this.isAvailable()) {
            throw new Error("Analytics service not available");
        }

        try {
            const [currentVisitors, stats, dailyVisitors] = await Promise.all([
                this.getCurrentVisitors(),
                this.getVisitorStats(`${days}daysAgo`, "today"),
                this.getDailyVisitors(days),
            ]);

            return {
                currentVisitors,
                stats,
                dailyVisitors,
            };
        } catch (error) {
            console.error("[Analytics] Error fetching overview:", error);
            throw error;
        }
    }
}

// Export singleton instance
export const analyticsService = new AnalyticsService();
