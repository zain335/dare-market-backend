import { config } from 'dotenv';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { prisma } from '../src/db/prisma-client';

// Load test environment variables
config({ path: './.env' });

// Create a test wallet for use across tests
export const TEST_WALLET = Keypair.generate();
export const TEST_CONNECTION = new Connection('http://localhost:8899', 'confirmed'); // Local validator URL

// Mock environment variables for testing
process.env.SOLANA_RPC_URL = 'http://localhost:8899';
process.env.FEE_RECIPIENT_ADDRESS = Keypair.generate().publicKey.toString();
process.env.TOKEN_PROGRAM_ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
process.env.DARE_PAYOUT_MIN = (1 * LAMPORTS_PER_SOL).toString(); // 1 SOL
process.env.DARE_PAYOUT_MAX = (100 * LAMPORTS_PER_SOL).toString(); // 100 SOL

// Helper function to create IPFS CID buffer
export function createTestCidBuffer(): Buffer {
    // Create a mock IPFS CID that's exactly 65 bytes
    const buffer = Buffer.alloc(65);
    buffer.write('QmTest1234567890TestCIDForDareCreationTestingPurposesOnly12345678901234', 0, 'utf8');
    return buffer;
}

// Helper function to fund a test wallet
export async function fundTestWallet(connection: Connection, wallet: Keypair, amount: number = 100): Promise<void> {
    const airdropSignature = await connection.requestAirdrop(
        wallet.publicKey,
        amount * LAMPORTS_PER_SOL
    );
    await connection.confirmTransaction(airdropSignature);
}

// Add global test cleanup
export async function cleanupTestDatabase(): Promise<void> {
    try {
        // Clean up test data in reverse order to respect foreign key constraints
        await prisma.donkeyEvent.deleteMany();
        await prisma.donkeySnapshot.deleteMany();
        await prisma.candle.deleteMany();
        await prisma.donation.deleteMany();
        await prisma.chatMessage.deleteMany();
        await prisma.profile.deleteMany();
        await prisma.liveStream.deleteMany();
        await prisma.fireblocksVault.deleteMany();
        await prisma.trade.deleteMany();
        await prisma.dareEvent.deleteMany();
        await prisma.dare.deleteMany();
        await prisma.moderator.deleteMany();
        await prisma.config.deleteMany();
    } catch (error) {
        console.warn('Database cleanup failed:', error);
    }
} 