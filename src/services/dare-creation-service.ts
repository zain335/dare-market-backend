import { BN } from '@coral-xyz/anchor';
import {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    SYSVAR_RENT_PUBKEY,
    Transaction
} from '@solana/web3.js';

import {
    CreateDareRequest,
    CreateDareResponse,
    DareConfiguration
} from '../types/dare';
import {
    calculateEstimatedFees,
    convertHoursToSeconds,
    convertIpfsCidToBytes,
    convertSolToLamports
} from '../utils/dare-utils';

import { BaseDareService } from './base-dare-service';

export class DareCreationService extends BaseDareService {

    constructor(connection: Connection, config: DareConfiguration, wallet: Keypair) {
        super(connection, config, wallet);
    }

    async createDareTransaction(request: CreateDareRequest): Promise<CreateDareResponse> {
        try {
            // Validate and convert creator public key
            let creator: PublicKey;
            try {
                creator = new PublicKey(request.creatorPublicKey);
            } catch {
                throw new Error('Invalid creator public key format');
            }

            const payoutLamports = convertSolToLamports(request.payoutSol);
            const durationSeconds = convertHoursToSeconds(request.openDurationHours);

            // Generate new token mint keypair ON THE BACKEND
            const tokenMint = Keypair.generate();

            // Find the actual config PDA that exists
            const configPDA = await this.findActualConfigPDA();

            // Fetch config account to get the on-chain fee recipient
            const configAccountOnChain = await (this.program.account as any).configuration.fetch(configPDA);
            const expectedFeeRecipient = configAccountOnChain.feeRecipient as PublicKey;
            const expectedTokenProgram = configAccountOnChain.tokenProgram as PublicKey;

            // Calculate estimated fees for the UI
            const estimatedFees = await calculateEstimatedFees(
                this.connection,
                this.config,
                request.payoutSol
            );

            // Convert provided CID into fixed-length byte array expected by program
            const cidBuffer = convertIpfsCidToBytes(request.ipfsCid);
            const dareCidArray = Array.from(cidBuffer);

            // Build the transaction using Anchor method
            const txBuilder = this.program.methods
                .createDare(
                    dareCidArray,
                    new BN(payoutLamports),
                    new BN(durationSeconds),
                    request.isStreamOnly || false
                )
                .accounts({
                    user: creator,
                    config: configPDA,
                    feeRecipient: expectedFeeRecipient,
                    tokenMint: tokenMint.publicKey,
                    tokenProgram: expectedTokenProgram,
                    systemProgram: SystemProgram.programId,
                    rent: SYSVAR_RENT_PUBKEY
                })
                .signers([tokenMint]); // backend signs for the mint

            const instruction = await txBuilder.instruction();

            // Retrieve derived PDAs that Anchor computed for us for making the
            // response nicer to consumers.
            const preparedTx = await txBuilder.prepare();
            const dareStateAddress = preparedTx.pubkeys.dareState?.toString() || 'unknown';

            // Compose the transaction
            const transaction = new Transaction();
            transaction.add(instruction);

            const recentBlockhash = await this.connection.getLatestBlockhash();
            transaction.recentBlockhash = recentBlockhash.blockhash;
            transaction.feePayer = creator;

            // Partially sign with the mint keypair so the frontend only needs to
            // add the creator signature.
            transaction.partialSign(tokenMint);

            const serializedTransaction = transaction.serialize({
                requireAllSignatures: false
            }).toString('base64');

            return {
                success: true,
                transaction: serializedTransaction,
                mintAddress: tokenMint.publicKey.toString(),
                dareStateAddress,
                mintKeypair: JSON.stringify(Array.from(tokenMint.secretKey)), // expose for testing only
                estimatedFees
            };

        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }
} 