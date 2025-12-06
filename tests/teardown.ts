import { prisma } from '../src/db/prisma-client';

// Global test teardown - runs after each test
afterEach(async () => {
  // Clean up test data to prevent interference between tests
  try {
    // Only clean up in test environment
    if (process.env.NODE_ENV === 'test') {
      // Clean up in reverse order to respect foreign key constraints
      await prisma.donkeyEvent.deleteMany();
      await prisma.donkeySnapshot.deleteMany();
      await prisma.candle.deleteMany();
      await prisma.donation.deleteMany();
      await prisma.chatMessage.deleteMany();
      await prisma.trade.deleteMany();
      await prisma.dareEvent.deleteMany();
      await prisma.dare.deleteMany();
    }
  } catch (error) {
    // Silently fail cleanup to not interfere with test results
    console.warn('Test cleanup failed:', error);
  }
});

// Global teardown - runs after all tests complete
afterAll(async () => {
  try {
    // Stop any running intervals
    try {
      const { stopCleanupInterval } = await import('../src/realtime/realtime-server');
      stopCleanupInterval();
    } catch (error) {
      // Ignore if module not loaded
    }
    
    // Disconnect Prisma client to prevent hanging connections
    await prisma.$disconnect();
  } catch (error) {
    console.warn('Global teardown failed:', error);
  }
});

// Set NODE_ENV for tests
process.env.NODE_ENV = 'test';
