import { PrismaClient } from '@prisma/client';
import { Connection, PublicKey, Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { BN } from '@coral-xyz/anchor';
import {
    InstantBuyCreateData,
    CreateInstantBuyResponse,
    ConfirmInstantBuyResponse,
    GetInstantBuyStatusResponse,
    InstantBuyStatus,
    INSTANT_BUY_MULTIPLIER
} from '../types/next-level-dare';
import { DareConfiguration, CreateDareRequest } from '../types/dare';
import { convertSolToLamports, convertLamportsToSol, ValidationError } from '../utils/dare-utils';
import { DareCreationService } from './dare-creation-service';

export class InstantBuyService {
    private prisma: PrismaClient;
    private connection: Connection;
    private config: DareConfiguration;
    private wallet: Keypair;
    private dareCreationService: DareCreationService;

    constructor(connection: Connection, config: DareConfiguration, wallet: Keypair) {
        this.prisma = new PrismaClient();
        this.connection = connection;
        this.config = config;
        this.wallet = wallet;
        this.dareCreationService = new DareCreationService(connection, config, wallet);
    }

    // ---------- Instant Buy Management ----------

    async createInstantBuy(data: InstantBuyCreateData): Promise<CreateInstantBuyResponse> {
        try {
            // Validate submission exists
            const submission = await this.prisma.nextLevelSubmission.findUnique({
                where: { id: data.submissionId },
                include: {
                    votingSession: {
                        include: {
                            parentDare: true
                        }
                    }
                }
            });

            if (!submission) {
                throw new ValidationError('Submission not found');
            }

            // Validate voting session can be superseded
            const session = submission.votingSession;
            if (!['SUBMISSIONS_OPEN', 'VOTING_OPEN'].includes(session.status)) {
                throw new ValidationError('Cannot instant buy: voting session is closed or completed');
            }

            // Validate 1.5x rule
            const parentDarePayout = session.parentDare.payoutLamports;
            const requiredMinimum = parentDarePayout * BigInt(Math.floor(INSTANT_BUY_MULTIPLIER * 100)) / BigInt(100);
            
            if (data.payoutLamports < requiredMinimum) {
                const requiredSol = convertLamportsToSol(requiredMinimum);
                throw new ValidationError(`Instant buy payout must be at least ${INSTANT_BUY_MULTIPLIER}x the previous dare (${requiredSol} SOL)`);
            }

            // Validate buyer wallet
            try {
                new PublicKey(data.buyerWallet);
            } catch {
                throw new ValidationError('Invalid buyer wallet address');
            }

            // Validate submission is safety approved
            if (!submission.safetyApproved) {
                throw new ValidationError('Cannot instant buy unapproved submission');
            }

            // Create instant buy record
            const instantBuy = await this.prisma.instantBuy.create({
                data: {
                    submissionId: data.submissionId,
                    buyerWallet: data.buyerWallet,
                    payoutLamports: data.payoutLamports,
                    status: 'PENDING',
                    txSignature: data.txSignature
                }
            });

            // Create funding transaction for the buyer
            const fundingTransaction = await this.createFundingTransaction(
                data.buyerWallet,
                data.payoutLamports
            );

            return {
                success: true,
                instantBuy: {
                    id: instantBuy.id,
                    submissionId: instantBuy.submissionId,
                    buyerWallet: instantBuy.buyerWallet,
                    payoutLamports: instantBuy.payoutLamports.toString(),
                    status: instantBuy.status,
                    createdAt: instantBuy.createdAt.toISOString()
                },
                transaction: fundingTransaction,
                estimatedCosts: {
                    payoutAmount: convertLamportsToSol(data.payoutLamports),
                    total: convertLamportsToSol(data.payoutLamports)
                }
            };

        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }

    async confirmInstantBuy(instantBuyId: string, txSignature: string): Promise<ConfirmInstantBuyResponse> {
        try {
            // Get instant buy record
            const instantBuy = await this.prisma.instantBuy.findUnique({
                where: { id: instantBuyId },
                include: {
                    submission: {
                        include: {
                            votingSession: true
                        }
                    }
                }
            });

            if (!instantBuy) {
                throw new ValidationError('Instant buy not found');
            }

            if (instantBuy.status !== 'PENDING') {
                throw new ValidationError('Instant buy is not in pending status');
            }

            // Verify transaction on blockchain
            const txResult = await this.verifyFundingTransaction(txSignature, instantBuy.payoutLamports);
            if (!txResult.success) {
                throw new ValidationError(`Transaction verification failed: ${txResult.error}`);
            }

            // Update instant buy and voting session in transaction
            const [updatedInstantBuy] = await this.prisma.$transaction([
                this.prisma.instantBuy.update({
                    where: { id: instantBuyId },
                    data: {
                        status: 'CONFIRMED',
                        txSignature: txSignature,
                        confirmedAt: new Date()
                    }
                }),
                this.prisma.votingSession.update({
                    where: { id: instantBuy.submission.votingSessionId },
                    data: {
                        status: 'SUPERSEDED_BY_INSTANT_BUY',
                        winnerSubmissionId: instantBuy.submissionId,
                        projectFunded: false // User funded, not project
                    }
                })
            ]);

            // Create the actual dare using the winning submission
            const createdDare = await this.createDareFromInstantBuy(instantBuy);

            return {
                success: true,
                instantBuy: {
                    id: updatedInstantBuy.id,
                    status: updatedInstantBuy.status,
                    confirmedAt: updatedInstantBuy.confirmedAt?.toISOString() || ''
                },
                createdDare
            };

        } catch (error) {
            // Mark instant buy as failed
            await this.prisma.instantBuy.update({
                where: { id: instantBuyId },
                data: { status: 'FAILED' }
            }).catch(() => {}); // Don't fail on cleanup error

            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }

    async getInstantBuyStatus(instantBuyId: string): Promise<GetInstantBuyStatusResponse> {
        try {
            const instantBuy = await this.prisma.instantBuy.findUnique({
                where: { id: instantBuyId }
            });

            if (!instantBuy) {
                throw new ValidationError('Instant buy not found');
            }

            return {
                success: true,
                instantBuy: {
                    id: instantBuy.id,
                    submissionId: instantBuy.submissionId,
                    buyerWallet: instantBuy.buyerWallet,
                    payoutLamports: instantBuy.payoutLamports.toString(),
                    status: instantBuy.status,
                    createdAt: instantBuy.createdAt.toISOString(),
                    confirmedAt: instantBuy.confirmedAt?.toISOString(),
                    txSignature: instantBuy.txSignature || undefined
                }
            };

        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }

    async cancelInstantBuy(instantBuyId: string, buyerWallet: string): Promise<{ success: boolean; error?: string }> {
        try {
            const instantBuy = await this.prisma.instantBuy.findUnique({
                where: { id: instantBuyId }
            });

            if (!instantBuy) {
                throw new ValidationError('Instant buy not found');
            }

            if (instantBuy.buyerWallet !== buyerWallet) {
                throw new ValidationError('Unauthorized: Not the buyer');
            }

            if (instantBuy.status !== 'PENDING') {
                throw new ValidationError('Cannot cancel: instant buy is not pending');
            }

            await this.prisma.instantBuy.update({
                where: { id: instantBuyId },
                data: { status: 'CANCELLED' }
            });

            return { success: true };

        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error'
            };
        }
    }

    // ---------- Private Helper Methods ----------

    private async createFundingTransaction(buyerWallet: string, payoutLamports: bigint): Promise<string> {
        try {
            const buyer = new PublicKey(buyerWallet);
            const feeRecipient = this.config.feeRecipient;

            // Create transfer instruction
            const transferInstruction = SystemProgram.transfer({
                fromPubkey: buyer,
                toPubkey: feeRecipient,
                lamports: Number(payoutLamports)
            });

            // Build transaction
            const transaction = new Transaction();
            transaction.add(transferInstruction);

            const recentBlockhash = await this.connection.getLatestBlockhash();
            transaction.recentBlockhash = recentBlockhash.blockhash;
            transaction.feePayer = buyer;

            // Serialize transaction for frontend signing
            return transaction.serialize({
                requireAllSignatures: false
            }).toString('base64');

        } catch (error) {
            throw new Error(`Failed to create funding transaction: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    private async verifyFundingTransaction(txSignature: string, expectedAmount: bigint): Promise<{ success: boolean; error?: string }> {
        try {
            // Get transaction details
            const tx = await this.connection.getTransaction(txSignature, {
                commitment: 'confirmed'
            });

            if (!tx) {
                return { success: false, error: 'Transaction not found' };
            }

            if (tx.meta?.err) {
                return { success: false, error: 'Transaction failed on blockchain' };
            }

            // Verify transfer amount (simplified - in production, check postBalances vs preBalances)
            const transferAmount = tx.meta?.postBalances && tx.meta?.preBalances 
                ? BigInt(tx.meta.preBalances[0] - tx.meta.postBalances[0])
                : BigInt(0);

            if (transferAmount < expectedAmount) {
                return { success: false, error: 'Insufficient transfer amount' };
            }

            return { success: true };

        } catch (error) {
            return { 
                success: false, 
                error: `Transaction verification error: ${error instanceof Error ? error.message : 'Unknown error'}` 
            };
        }
    }

    private async createDareFromInstantBuy(instantBuy: any): Promise<{ mintAddress: string; dareStateAddress: string } | undefined> {
        try {
            const submission = await this.prisma.nextLevelSubmission.findUnique({
                where: { id: instantBuy.submissionId }
            });

            if (!submission) {
                throw new Error('Submission not found');
            }

            // Use buyer's wallet as creator since they're funding it
            const dareRequest: CreateDareRequest = {
                creatorPublicKey: instantBuy.buyerWallet,
                ipfsCid: submission.ipfsCid || '',
                payoutSol: convertLamportsToSol(submission.proposedPayout),
                openDurationHours: 48, // Default 48 hours
                isStreamOnly: submission.isStreamOnly
            };

            const dareResponse = await this.dareCreationService.createDareTransaction(dareRequest);

            if (dareResponse.success && dareResponse.mintAddress && dareResponse.dareStateAddress) {
                // Update voting session to show dare was created
                await this.prisma.votingSession.update({
                    where: { id: submission.votingSessionId },
                    data: { status: 'DARE_CREATED' }
                });

                return {
                    mintAddress: dareResponse.mintAddress,
                    dareStateAddress: dareResponse.dareStateAddress
                };
            }

            throw new Error('Failed to create dare: ' + dareResponse.error);

        } catch (error) {
            throw new Error(`Dare creation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    // ---------- Background Job Methods ----------

    async processExpiredInstantBuys(): Promise<void> {
        try {
            // Mark instant buys as failed if they've been pending too long (e.g., 1 hour)
            const oneHourAgo = new Date();
            oneHourAgo.setHours(oneHourAgo.getHours() - 1);

            await this.prisma.instantBuy.updateMany({
                where: {
                    status: 'PENDING',
                    createdAt: {
                        lte: oneHourAgo
                    }
                },
                data: {
                    status: 'FAILED'
                }
            });

        } catch (error) {
            console.error('Error processing expired instant buys:', error);
        }
    }

    async cleanup(): Promise<void> {
        await this.prisma.$disconnect();
    }
}