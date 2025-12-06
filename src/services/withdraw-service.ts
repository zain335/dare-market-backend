import {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    Transaction
} from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';

import {
    WithdrawDareRequest,
    WithdrawDareResponse,
    DareConfiguration
} from '../types/dare';
import {
    findDareStatePDA,
    findTokenVaultPDA,
    findUserAssociatedTokenAccount
} from '../utils/dare-utils';

import { BaseDareService } from './base-dare-service';

export class WithdrawService extends BaseDareService {
    constructor(connection: Connection, config: DareConfiguration, wallet: Keypair) {
        super(connection, config, wallet);
    }

    /**
     * Creates an unsigned transaction for the dare owner to withdraw the SOL
     * and vault tokens they initially put up for the dare. The on-chain program
     * will enforce that the dare is in a withdraw-able state (failed / expired
     * with elapsed grace period).
     */
    async withdrawFromDare(request: WithdrawDareRequest): Promise<WithdrawDareResponse> {
        try {
            // Validate inputs --------------------------------------------------
            let owner: PublicKey;
            let tokenMint: PublicKey;
            try { owner = new PublicKey(request.ownerPublicKey); } catch {
                throw new Error('Invalid owner public key format');
            }
            try { tokenMint = new PublicKey(request.tokenMint); } catch {
                throw new Error('Invalid token mint address format');
            }

            // Derive PDAs / fetch state --------------------------------------
            const [dareStatePDA] = await findDareStatePDA(tokenMint);
            const dareStateAccount = await (this.program.account as any).dare.fetch(dareStatePDA);

            // Ensure the caller is indeed the dare creator
            if (!dareStateAccount.creator.equals(owner)) {
                throw new Error('Only the dare creator can withdraw');
            }

            const tokenProgram: PublicKey = dareStateAccount.tokenProgram as PublicKey;
            const [tokenVaultPDA] = await findTokenVaultPDA(tokenMint, dareStatePDA);
            const ownerAta = findUserAssociatedTokenAccount(owner, tokenMint, tokenProgram);

            // Prepare config PDA (needed by program although not explicitly in tests)
            const configPDA = await this.findActualConfigPDA();

            // Build withdraw instruction -------------------------------------
            const txBuilder = (this.program as any).methods.withdrawFromDare().accounts({
                owner,
                config: configPDA,
                tokenMint,
                dareState: dareStatePDA,
                tokenVaultPda: tokenVaultPDA,
                ownerAta,
                tokenProgram,
                systemProgram: SystemProgram.programId
            });

            const withdrawIx = await txBuilder.instruction();

            // Ensure owner ATA exists (no-op if already created) -------------
            const ataIx = createAssociatedTokenAccountIdempotentInstruction(
                owner,
                ownerAta,
                owner,
                tokenMint,
                tokenProgram
            );

            // Compose transaction --------------------------------------------
            const tx = new Transaction();
            tx.add(ataIx, withdrawIx);

            const recent = await this.connection.getLatestBlockhash();
            tx.recentBlockhash = recent.blockhash;
            tx.feePayer = owner;

            const serialized = tx.serialize({ requireAllSignatures: false }).toString('base64');

            return {
                success: true,
                transaction: serialized,
                tokenMintAddress: tokenMint.toString(),
                dareStateAddress: dareStatePDA.toString(),
                ownerAtaAddress: ownerAta.toString()
            };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }
} 