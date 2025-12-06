import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { prisma } from '../db/prisma-client';

const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export interface DonationRequest {
  donorPublicKey: string;
  recipientPublicKey: string;
  dareMint?: string;
  amountSol: number; // amount in SOL (can be fractional)
}

export interface DonationResponse {
  success: boolean;
  donationId?: string;
  transaction?: string; // base64-encoded unsigned transaction
  error?: string;
}

/**
 * DonationService constructs an unsigned SOL transfer transaction so that the
 * frontend wallet can sign & submit it. No Fireblocks involvement – it is a
 * direct SystemProgram transfer from donor to recipient.
 */
export class DonationService {
  constructor(private readonly connection: Connection) {}

  async buildDonationTransaction(req: DonationRequest): Promise<DonationResponse> {
    try {
      console.log('Building donation tx:', req);
      const donor = new PublicKey(req.donorPublicKey);
      const recipient = new PublicKey(req.recipientPublicKey);
      if (req.amountSol <= 0) {
        throw new Error('amountSol must be > 0');
      }

      const lamports = Math.round(req.amountSol * LAMPORTS_PER_SOL);

      // Create DB record first
      const donationId = (global as any).crypto?.randomUUID?.() ?? require('crypto').randomUUID();
      await (prisma as any).donation.create({
        data: {
          id: donationId,
          dareMint: req.dareMint ?? null,
          donor: donor.toString(),
          recipient: recipient.toString(),
          lamports: BigInt(lamports),
          status: 'PENDING'
        }
      });

      const transferIx = SystemProgram.transfer({
        fromPubkey: donor,
        toPubkey: recipient,
        lamports
      });

      const memoIx = new TransactionInstruction({
        keys: [],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(donationId, 'utf8')
      });

      const tx = new Transaction().add(transferIx, memoIx);
      const { blockhash } = await this.connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = donor;

      const serialized = tx.serialize({ requireAllSignatures: false }).toString('base64');
      return { success: true, donationId, transaction: serialized };
    } catch (err: any) {
      console.error('Failed to build donation tx:', err);
      return { success: false, error: err?.message ?? 'unknown error' };
    }
  }
}