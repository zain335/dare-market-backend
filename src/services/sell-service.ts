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
    SellTokenRequest,
    SellTokenResponse,
    DareConfiguration,
    PROGRAM_ID
} from '../types/dare';
import {
    validateSellRequest,
    findConfigPDA,
    findDareStatePDA,
    findTokenVaultPDA,
    findUserAssociatedTokenAccount
} from '../utils/dare-utils';

export class SellService {
    private connection: Connection;
    private config: DareConfiguration;
    private provider: AnchorProvider;
    private program: Program;
    private wallet: Keypair;

    constructor(connection: Connection, config: DareConfiguration, wallet: Keypair) {
        this.connection = connection;
        this.config = config;
        this.wallet = wallet;
        this.provider = new AnchorProvider(connection, new Wallet(wallet), AnchorProvider.defaultOptions());
        this.program = new Program(require('../idl/dare_tokens.json'), this.provider);
    }

    public async findActualConfigPDA(): Promise<PublicKey> {
        const [theoretical] = await findConfigPDA();
        const acc = await this.connection.getAccountInfo(theoretical);
        if (acc) return theoretical;
        const known = new PublicKey('FKDvHzQ2dRREQi8WVjHbeyELPRTKnyy1YZxvwEUPN2U1');
        const knownAcc = await this.connection.getAccountInfo(known);
        if (knownAcc && knownAcc.owner.equals(PROGRAM_ID)) return known;
        throw new Error('No valid config account');
    }

    /**
     * Estimate SOL proceeds for selling `sellAmount` token atoms.
     * @param tokenMint The token mint public key
     * @param sellAmount Amount of tokens to sell (in token atoms)
     * @returns Object containing solOut (before fee), tradingFee, and netSol (after fee)
     */
    async estimateSellReturn(
        tokenMint: PublicKey,
        sellAmount: bigint
    ): Promise<{
        solOut: number;      // SOL before fee
        tradingFee: number;  // Fee amount
        netSol: number;      // SOL after fee (what seller receives)
    }> {
        const [dareStatePDA] = await findDareStatePDA(tokenMint);
        const dareStateAccount = await (this.program.account as any).dare.fetch(dareStatePDA);

        const configPDA = await this.findActualConfigPDA();
        const configAccount = await (this.program.account as any).configuration.fetch(configPDA);

        const v0 = BigInt(dareStateAccount.v0.toString());
        const v1 = BigInt(dareStateAccount.v1.toString());
        const reserve0 = BigInt(dareStateAccount.reserve0.toString());
        const reserve1 = BigInt(dareStateAccount.reserve1.toString());
        const tradeFeeBps = Number(configAccount.tradeFeeBps);

        // Pure math - constant product, mirrors on-chain get_amount_out_sol
        const fullSol = reserve0 + v0;
        const fullTkn = reserve1 + v1;

        const k = fullSol * fullTkn;
        const newFullTkn = fullTkn + sellAmount;
        const newFullSol = k / newFullTkn;
        const solOutLamports = fullSol - newFullSol;

        const feeLamports = (solOutLamports * BigInt(tradeFeeBps)) / 10000n;
        const netLamports = solOutLamports - feeLamports;

        const toSol = (lamports: bigint) => Number(lamports) / 1e9;

        return {
            solOut: toSol(solOutLamports),
            tradingFee: toSol(feeLamports),
            netSol: toSol(netLamports)
        };
    }

    async sellTokensTransaction(request: SellTokenRequest): Promise<SellTokenResponse> {
        try {
            validateSellRequest(request.sellAmount, request.minOut, request.tokenMint, request.userPublicKey);

            const user = new PublicKey(request.userPublicKey);
            const tokenMint = new PublicKey(request.tokenMint);
            const sellAmount = new BN(request.sellAmount);
            const minOut = new BN(request.minOut);

            const [dareStatePDA] = await findDareStatePDA(tokenMint);
            const dareStateAccount = await (this.program.account as any).dare.fetch(dareStatePDA);
            const configPDA = await this.findActualConfigPDA();
            const configAccount = await (this.program.account as any).configuration.fetch(configPDA);

            const tokenProgram: PublicKey = dareStateAccount.tokenProgram;
            const [tokenVaultPDA] = await findTokenVaultPDA(tokenMint, dareStatePDA);
            const userAta = findUserAssociatedTokenAccount(user, tokenMint, tokenProgram);

            // Build sell instruction
            const sellIx = await this.program.methods.sell(sellAmount, minOut).accounts({
                user,
                config: configPDA,
                dareState: dareStatePDA,
                feeRecipient: configAccount.feeRecipient as PublicKey,
                tokenMint,
                tokenProgram,
                tokenVaultPda: tokenVaultPDA,
                userAta,
                systemProgram: SystemProgram.programId
            }).instruction();

            // Ensure ATA exists
            const ataIx = createAssociatedTokenAccountIdempotentInstruction(user, userAta, user, tokenMint, tokenProgram);

            const tx = new Transaction().add(ataIx, sellIx);
            const recent = await this.connection.getLatestBlockhash();
            tx.recentBlockhash = recent.blockhash;
            tx.feePayer = user;

            const serialized = tx.serialize({ requireAllSignatures: false }).toString('base64');

            return {
                success: true,
                transaction: serialized,
                tokenMintAddress: tokenMint.toString(),
                dareStateAddress: dareStatePDA.toString(),
                userAtaAddress: userAta.toString()
            };
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
        }
    }
} 