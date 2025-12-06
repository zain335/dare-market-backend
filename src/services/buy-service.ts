import {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    Transaction
} from '@solana/web3.js';
import { Program, AnchorProvider, Wallet, BN } from '@coral-xyz/anchor';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { 
    BuyTokenRequest,
    BuyTokenResponse,
    DareConfiguration,
    PROGRAM_ID
} from '../types/dare';
import {
    validateBuyRequest,
    findConfigPDA,
    findDareStatePDA,
    findTokenVaultPDA,
    findUserAssociatedTokenAccount,
    calculateTradingFee,
    convertLamportsToSol
} from '../utils/dare-utils';

export class BuyService {
    private connection: Connection;
    private config: DareConfiguration;
    private provider: AnchorProvider;
    private program: Program;
    private wallet: Keypair;

    /**
     * Price-first: spend up to `solLamports` and receive the maximum tokens the
     * curve allows (including trading fee).  Uses a simple 1-token stepping
     * loop – adequate for backend use and keeps code readable. If budget is too
     * small to buy even 1 token it returns error.
     */
    async buyForSol(req: { tokenMint: string; solLamports: string; userPublicKey: string }): Promise<BuyTokenResponse & { tokensOut?: string }> {
        try {
            const solBudget = BigInt(req.solLamports);
            if (solBudget <= 0n) return { success: false, error: 'solLamports must be > 0' };

            const tokenMint = new PublicKey(req.tokenMint);
            const buyerPk   = new PublicKey(req.userPublicKey);

            // Ensure dare is tradable and fetch parameters
            const dareInfo = await this.getDareStateInfo(tokenMint);
            if (!dareInfo.isActive) return { success:false, error:'dare not tradable' };
            const dareAcc  = await (this.program.account as any).dare.fetch(dareInfo.dareState);

            let v0 = BigInt(dareAcc.v0);
            let v1 = BigInt(dareAcc.v1);
            let r0 = BigInt(dareAcc.reserve0);   // lamports
            let r1 = BigInt(dareAcc.reserve1);   // tokens (raw)
            const feeBps = BigInt(dareInfo.tradeFeeBps);

            let tokensOut = 0n;
            let spent     = 0n;
            const ONE    = 1n;
            const FEE_DIVISOR = 10000n;

            for (let step = 0; step < 1_000_000; step++) { // safety cap
                // constant-product invariant (reserveSol+v0) * (reserveTkn+v1) = k
                const k = (r0 + v0) * (r1 + v1);
                const newFullTkn = r1 + v1 + ONE;       // after buying 1 more token
                const newFullSol = k / newFullTkn;
                const deltaLamports = (r0 + v0) - newFullSol;   // price for 1 token
                const feeLamports   = deltaLamports * feeBps / FEE_DIVISOR;
                const totalCost     = deltaLamports + feeLamports;

                if (spent + totalCost > solBudget) break;

                spent     += totalCost;
                tokensOut += ONE;
                v1        += ONE;        // virtual bucket consumed
            }

            if (tokensOut === 0n) return { success:false, error:'Budget too small to buy any tokens' };

            // Build transaction using existing quantity-first helper
            const resp = await this.buyTokensTransaction({
                tokenMint: tokenMint.toString(),
                buyAmount: tokensOut.toString(),
                payCap: solBudget.toString(),
                userPublicKey: buyerPk.toString()
            });
            return { ...resp, tokensOut: tokensOut.toString() };
        } catch (err:any) {
            return { success:false, error: err?.message ?? 'unknown error' };
        }
    }

    constructor(connection: Connection, config: DareConfiguration, wallet: Keypair) {
        this.connection = connection;
        this.config = config;
        this.wallet = wallet;
        
        // Initialize Anchor provider with the wallet
        this.provider = new AnchorProvider(
            connection,
            new Wallet(wallet),
            AnchorProvider.defaultOptions()
        );
        
        // Initialize the program with JSON IDL
        const idlData = require('../idl/dare_tokens.json');
        this.program = new Program(
            idlData,
            this.provider
        );
    }

    async findActualConfigPDA(): Promise<PublicKey> {
        // Check if the theoretically correct PDA exists
        const [theoreticalConfigPDA] = await findConfigPDA();
        const theoreticalAccount = await this.connection.getAccountInfo(theoreticalConfigPDA);
        
        if (theoreticalAccount) {
            return theoreticalConfigPDA;
        }
        
        // Check the address we know exists from local deployment
        const knownConfigAddress = new PublicKey('FKDvHzQ2dRREQi8WVjHbeyELPRTKnyy1YZxvwEUPN2U1');
        const knownAccount = await this.connection.getAccountInfo(knownConfigAddress);
        
        if (knownAccount && knownAccount.owner.equals(PROGRAM_ID)) {
            console.log('Using known config address:', knownConfigAddress.toString());
            return knownConfigAddress;
        }
        
        throw new Error('No valid config account found');
    }

    async getDareStateInfo(tokenMint: PublicKey): Promise<{
        dareState: PublicKey;
        tokenProgram: PublicKey;
        feeRecipient: PublicKey;
        tradeFeeBps: number;
        isActive: boolean;
    }> {
        const [dareStatePDA] = await findDareStatePDA(tokenMint);
        
        try {
            const dareStateAccount = await (this.program.account as any).dare.fetch(dareStatePDA);
            const configPDA = await this.findActualConfigPDA();
            const configAccount = await (this.program.account as any).configuration.fetch(configPDA);
            
            // Check if dare is in a tradable state
            const isActive = dareStateAccount.tradeStatus.open !== undefined;
            
            return {
                dareState: dareStatePDA,
                tokenProgram: dareStateAccount.tokenProgram,
                feeRecipient: configAccount.feeRecipient,
                tradeFeeBps: Number(configAccount.tradeFeeBps),
                isActive
            };
        } catch (error) {
            throw new Error(`Failed to fetch dare state: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    async estimateBuyCost(
        tokenMint: PublicKey,
        buyAmount: bigint
    ): Promise<{
        solRequired: number;
        tradingFee: number;
        total: number;
    }> {
        const [dareStatePDA] = await findDareStatePDA(tokenMint);
        
        try {
            const dareStateAccount = await (this.program.account as any).dare.fetch(dareStatePDA);
            const configPDA = await this.findActualConfigPDA();
            const configAccount = await (this.program.account as any).configuration.fetch(configPDA);
            
            // Get current bonding curve parameters
            const v0 = BigInt(dareStateAccount.v0);
            const v1 = BigInt(dareStateAccount.v1);
            const reserve0 = BigInt(dareStateAccount.reserve0); // lamports
            const reserve1 = BigInt(dareStateAccount.reserve1); // tokens (9-dec)

            const fullSol = reserve0 + v0;
            const fullTkn = reserve1 + v1;

            const k = fullSol * fullTkn;
            const newFullTkn = fullTkn + buyAmount;
            const newFullSol = k / newFullTkn;
            const solNeededLamports = fullSol - newFullSol;

            const tradeFeeBps = Number(configAccount.tradeFeeBps);
            const feeLamports = solNeededLamports * BigInt(tradeFeeBps) / BigInt(10000);

            const totalLamports = solNeededLamports + feeLamports;

            const toNumber = (lamports: bigint) => Number(lamports) / 1e9;

            const solRequired = toNumber(solNeededLamports);
            const tradingFee = toNumber(feeLamports);
            const total = toNumber(totalLamports);
            
            return {
                solRequired,
                tradingFee,
                total
            };
        } catch (error) {
            throw new Error(`Failed to estimate buy cost: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    async buyTokensTransaction(request: BuyTokenRequest): Promise<BuyTokenResponse> {
        try {
            // Validate request
            validateBuyRequest(
                request.buyAmount,
                request.payCap,
                request.tokenMint,
                request.userPublicKey
            );

            // Convert string parameters to proper types
            const user = new PublicKey(request.userPublicKey);
            const tokenMint = new PublicKey(request.tokenMint);
            const buyAmount = new BN(request.buyAmount);
            const payCap = new BN(request.payCap);

            // Get dare state information
            const dareInfo = await this.getDareStateInfo(tokenMint);
            
            if (!dareInfo.isActive) {
                throw new Error('Dare is not in a tradable state');
            }

            // Get configuration
            const configPDA = await this.findActualConfigPDA();
            
            // Derive PDAs
            const [tokenVaultPDA] = await findTokenVaultPDA(tokenMint, dareInfo.dareState);
            const userAta = findUserAssociatedTokenAccount(
                user,
                tokenMint,
                dareInfo.tokenProgram
            );

            // Estimate costs for response
            const estimatedCosts = await this.estimateBuyCost(tokenMint, BigInt(request.buyAmount));

            console.log('Buy transaction details:');
            console.log('- User:', user.toString());
            console.log('- Token mint:', tokenMint.toString());
            console.log('- Dare state:', dareInfo.dareState.toString());
            console.log('- Token vault:', tokenVaultPDA.toString());
            console.log('- User ATA:', userAta.toString());
            console.log('- Buy amount:', request.buyAmount);
            console.log('- Pay cap:', request.payCap);

            // Build the buy instruction
            const txBuilder = this.program.methods
                .buy(buyAmount, payCap)
                .accounts({
                    user: user,
                    config: configPDA,
                    dareState: dareInfo.dareState,
                    feeRecipient: dareInfo.feeRecipient,
                    tokenMint: tokenMint,
                    tokenProgram: dareInfo.tokenProgram,
                    tokenVaultPda: tokenVaultPDA,
                    userAta: userAta,
                    systemProgram: SystemProgram.programId,
                });

            // Build the instruction
            const buyInstruction = await txBuilder.instruction();

            // Idempotently ensure the buyer's ATA exists (no-op if already created)
            const ataIx = createAssociatedTokenAccountIdempotentInstruction(
                user,              // payer (also owner)
                userAta,           // associated token account address
                user,              // owner
                tokenMint,         // mint
                dareInfo.tokenProgram
            );

            // Create transaction
            const transaction = new Transaction();
            transaction.add(ataIx, buyInstruction);

            // Add recent blockhash and fee payer
            const recentBlockhash = await this.connection.getLatestBlockhash();
            transaction.recentBlockhash = recentBlockhash.blockhash;
            transaction.feePayer = user;

            // Serialize the transaction (unsigned)
            const serializedTransaction = transaction.serialize({
                requireAllSignatures: false,
                verifySignatures: false
            }).toString('base64');

            return {
                success: true,
                transaction: serializedTransaction,
                tokenMintAddress: tokenMint.toString(),
                dareStateAddress: dareInfo.dareState.toString(),
                userAtaAddress: userAta.toString(),
                estimatedCosts: {
                    tokensRequested: request.buyAmount,
                    solRequired: estimatedCosts.solRequired,
                    tradingFee: estimatedCosts.tradingFee,
                    total: estimatedCosts.total
                }
            };

        } catch (error) {
            console.error('Error creating buy transaction:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'An unknown error occurred'
            };
        }
    }
} 