import { PublicKey, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js';
import {
    validateDareCreation,
    findConfigPDA,
    findDareStatePDA,
    findTokenVaultPDA,
    convertIpfsCidToBytes,
    convertHoursToSeconds,
    convertSolToLamports,
    ValidationError
} from '../../src/utils/dare-utils';
import { createTestCidBuffer, TEST_CONNECTION, TEST_WALLET, fundTestWallet } from '../setup';
import { DareConfiguration } from '../../src/types/dare';

describe('Dare Utils', () => {
    const mockConfig: DareConfiguration = {
        feeRecipient: new PublicKey('11111111111111111111111111111111'),
        tokenProgram: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
        darePayoutMin: BigInt(1_000_000_000), // 1 SOL
        darePayoutMax: BigInt(100_000_000_000), // 100 SOL
    };

    beforeAll(async () => {
        // Fund the test wallet for transactions
        await fundTestWallet(TEST_CONNECTION, TEST_WALLET);
    });

    describe('validateDareCreation', () => {
        it('should validate correct parameters', async () => {
            const validCid = createTestCidBuffer().toString();
            const validPayout = BigInt(50_000_000_000); // 50 SOL
            const validDuration = 7200; // 2 hours

            await expect(validateDareCreation(
                validCid,
                validPayout,
                validDuration,
                mockConfig
            )).resolves.not.toThrow();
        });

        it('should reject invalid IPFS CID length', async () => {
            const invalidCid = 'too_short';
            const validPayout = BigInt(50_000_000_000);
            const validDuration = 7200;

            await expect(validateDareCreation(
                invalidCid,
                validPayout,
                validDuration,
                mockConfig
            )).rejects.toThrow(ValidationError);
        });

        it('should reject payout below minimum', async () => {
            const validCid = createTestCidBuffer().toString();
            const invalidPayout = BigInt(500_000_000); // 0.5 SOL
            const validDuration = 7200;

            await expect(validateDareCreation(
                validCid,
                invalidPayout,
                validDuration,
                mockConfig
            )).rejects.toThrow(ValidationError);
        });

        it('should reject payout above maximum', async () => {
            const validCid = createTestCidBuffer().toString();
            const invalidPayout = BigInt(150_000_000_000); // 150 SOL
            const validDuration = 7200;

            await expect(validateDareCreation(
                validCid,
                invalidPayout,
                validDuration,
                mockConfig
            )).rejects.toThrow(ValidationError);
        });

        it('should reject duration below minimum', async () => {
            const validCid = createTestCidBuffer().toString();
            const validPayout = BigInt(50_000_000_000);
            const invalidDuration = 1800; // 30 minutes

            await expect(validateDareCreation(
                validCid,
                validPayout,
                invalidDuration,
                mockConfig
            )).rejects.toThrow(ValidationError);
        });

        it('should reject duration above maximum', async () => {
            const validCid = createTestCidBuffer().toString();
            const validPayout = BigInt(50_000_000_000);
            const invalidDuration = 259200; // 72 hours

            await expect(validateDareCreation(
                validCid,
                validPayout,
                invalidDuration,
                mockConfig
            )).rejects.toThrow(ValidationError);
        });
    });

    describe('PDA Derivation and Token Creation', () => {
        let tokenMint: Keypair;
        
        beforeEach(() => {
            // Create a new token mint keypair for each test
            tokenMint = Keypair.generate();
        });

        it('should derive config PDA', async () => {
            const [pda, bump] = await findConfigPDA();
            expect(pda).toBeInstanceOf(PublicKey);
            expect(typeof bump).toBe('number');
            expect(bump).toBeLessThan(256);

            // Verify the PDA is actually on curve
            const onCurve = PublicKey.isOnCurve(pda.toBytes());
            expect(onCurve).toBe(false); // PDAs should NOT be on curve
        });

        it('should derive dare state PDA and verify its a valid account', async () => {
            const [dareState, bump] = await findDareStatePDA(tokenMint.publicKey);
            
            expect(dareState).toBeInstanceOf(PublicKey);
            expect(typeof bump).toBe('number');
            expect(bump).toBeLessThan(256);

            // Verify the PDA is not on curve (as it should be for a PDA)
            const onCurve = PublicKey.isOnCurve(dareState.toBytes());
            expect(onCurve).toBe(false);

            // Verify the account doesn't exist yet (as it shouldn't until dare creation)
            const accountInfo = await TEST_CONNECTION.getAccountInfo(dareState);
            expect(accountInfo).toBeNull();
        });

        it('should derive token vault PDA and verify its a valid account', async () => {
            // First get the dare state PDA since we need it for the vault
            const [dareState] = await findDareStatePDA(tokenMint.publicKey);
            
            // Now derive the token vault PDA
            const [tokenVault, bump] = await findTokenVaultPDA(tokenMint.publicKey, dareState);
            
            expect(tokenVault).toBeInstanceOf(PublicKey);
            expect(typeof bump).toBe('number');
            expect(bump).toBeLessThan(256);

            // Verify the PDA is not on curve (as it should be for a PDA)
            const onCurve = PublicKey.isOnCurve(tokenVault.toBytes());
            expect(onCurve).toBe(false);

            // Verify the account doesn't exist yet (as it shouldn't until dare creation)
            const accountInfo = await TEST_CONNECTION.getAccountInfo(tokenVault);
            expect(accountInfo).toBeNull();
        });

        it('should derive different PDAs for different token mints', async () => {
            const tokenMint2 = Keypair.generate();
            
            // Get PDAs for first token mint
            const [dareState1] = await findDareStatePDA(tokenMint.publicKey);
            const [tokenVault1] = await findTokenVaultPDA(tokenMint.publicKey, dareState1);
            
            // Get PDAs for second token mint
            const [dareState2] = await findDareStatePDA(tokenMint2.publicKey);
            const [tokenVault2] = await findTokenVaultPDA(tokenMint2.publicKey, dareState2);
            
            // Verify all PDAs are different
            expect(dareState1.equals(dareState2)).toBe(false);
            expect(tokenVault1.equals(tokenVault2)).toBe(false);
        });
    });

    describe('Conversion Utils', () => {
        it('should convert IPFS CID to bytes', () => {
            const validCid = createTestCidBuffer().toString();
            const bytes = convertIpfsCidToBytes(validCid);
            expect(bytes.length).toBe(65);
        });

        it('should convert hours to seconds', () => {
            expect(convertHoursToSeconds(1)).toBe(3600);
            expect(convertHoursToSeconds(2.5)).toBe(9000);
            expect(convertHoursToSeconds(24)).toBe(86400);
        });

        it('should convert SOL to lamports', () => {
            expect(convertSolToLamports(1)).toBe(BigInt(1_000_000_000));
            expect(convertSolToLamports(2.5)).toBe(BigInt(2_500_000_000));
            expect(convertSolToLamports(100)).toBe(BigInt(100_000_000_000));
        });
    });
}); 