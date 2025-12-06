#!/usr/bin/env ts-node

/**
 * Backfill cron job script
 * Runs the complete backfill process every 5 minutes
 * 
 * Usage:
 *   npm run backfill
 *   or
 *   npx ts-node src/scripts/run-backfill.ts
 *   or
 *   yarn ts-node src/scripts/run-backfill.ts
 */

import dotenv from 'dotenv';
import { BackfillService } from '../services/backfill-service';

// Load environment variables
dotenv.config();

// Backfill interval in milliseconds (5 minutes)
const BACKFILL_INTERVAL = 5 * 60 * 1000; // 5 minutes

let isRunning = false;
let backfillService: BackfillService;

async function runBackfillCycle() {
  if (isRunning) {
    console.log('⏳ Previous backfill still running, skipping this cycle...');
    return;
  }

  isRunning = true;
  const startTime = Date.now();
  
  try {
    console.log(`🚀 Starting backfill cycle at ${new Date().toISOString()}`);
    console.log('Environment:', process.env.NODE_ENV || 'development');
    
    await backfillService.runBackfill();
    
    const duration = Date.now() - startTime;
    console.log(`✅ Backfill cycle completed successfully in ${duration}ms`);
    console.log(`⏰ Next backfill scheduled in 5 minutes...`);
    
  } catch (error) {
    const duration = Date.now() - startTime;
    console.error(`❌ Backfill cycle failed after ${duration}ms:`, error);
    console.log(`⏰ Will retry in 5 minutes...`);
  } finally {
    isRunning = false;
  }
}

async function main() {
  console.log('🔄 Starting backfill cron job (every 5 minutes)...');
  console.log('Environment:', process.env.NODE_ENV || 'development');
  console.log(`📅 Started at: ${new Date().toISOString()}`);
  
  try {
    // Initialize backfill service once
    backfillService = new BackfillService();
    
    // Run first backfill immediately
    await runBackfillCycle();
    
    // Schedule subsequent backfills every 5 minutes
    const intervalId = setInterval(runBackfillCycle, BACKFILL_INTERVAL);
    
    console.log('✅ Backfill cron job started successfully');
    console.log('Press Ctrl+C to stop the cron job');
    
    // Keep the process alive
    process.on('SIGINT', () => {
      console.log('\n⚠️  Stopping backfill cron job...');
      clearInterval(intervalId);
      process.exit(0);
    });
    
    process.on('SIGTERM', () => {
      console.log('\n⚠️  Backfill cron job terminated');
      clearInterval(intervalId);
      process.exit(0);
    });
    
  } catch (error) {
    console.error('💥 Failed to start backfill cron job:', error);
    process.exit(1);
  }
}

// Run the backfill cron job
main().catch((error) => {
  console.error('💥 Unexpected error starting cron job:', error);
  process.exit(1);
});
