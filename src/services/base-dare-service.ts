import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Program, Wallet } from "@coral-xyz/anchor";
import {
  DareConfiguration,
  PROGRAM_ID,
  GetDareStateRequest,
  GetDareStateResponse,
} from "../types/dare";
import {
  findConfigPDA,
  findDareStatePDA,
  checkDareExpiration,
  formatSubmittersArray,
  formatDareStatusFromAnchor,
  formatTradeStatusFromAnchor,
} from "../utils/dare-utils";
import { prisma } from "../db/prisma-client";

/**
 * BaseDareService encapsulates common provider/program setup and shared helper
 * methods that are needed by most dare-related service classes.  All concrete
 * service classes should extend this base class rather than duplicating logic.
 */
export abstract class BaseDareService {
  protected connection: Connection;
  protected config: DareConfiguration;
  protected provider: AnchorProvider;
  protected program: Program;
  protected wallet: Keypair;

  protected constructor(
    connection: Connection,
    config: DareConfiguration,
    wallet: Keypair
  ) {
    this.connection = connection;
    this.config = config;
    this.wallet = wallet;

    // Anchor provider initialisation
    this.provider = new AnchorProvider(
      connection,
      new Wallet(wallet),
      AnchorProvider.defaultOptions()
    );

    // Program initialisation (IDL is emitted by the on-chain program)
    // We keep require() to avoid TS complaints when JSON imports are not enabled.
    const idlData = require("../idl/dare_tokens.json");
    this.program = new Program(idlData, this.provider);
  }

  /**
   * The program configuration PDA was migrated a few times during the PoC so we
   * compute the canonical PDA and fall back to the known address that exists
   * on devnet/mainnet when the canonical one is missing to remain
   * backwards-compatible.
   */
  protected async findActualConfigPDA(): Promise<PublicKey> {
    const [theoreticalConfigPDA] = await findConfigPDA();
    const theoreticalAccount = await this.connection.getAccountInfo(
      theoreticalConfigPDA
    );
    if (theoreticalAccount) {
      return theoreticalConfigPDA;
    }

    // Fallback – well-known config address from local deployment.
    const knownConfigAddress = new PublicKey(
      "FKDvHzQ2dRREQi8WVjHbeyELPRTKnyy1YZxvwEUPN2U1"
    );
    const knownAccount = await this.connection.getAccountInfo(
      knownConfigAddress
    );
    console.log({ knownAccount, owner: knownAccount?.owner, PROGRAM_ID });
    if (knownAccount && knownAccount.owner.equals(PROGRAM_ID)) {
      return knownConfigAddress;
    }

    throw new Error("No valid config account found on the cluster");
  }

  /**
   * Convenience wrapper around the on-chain fetch that returns a nicely typed
   * and formatted dare state object ready to be consumed by higher layers.
   */
  protected async getDareState(
    request: GetDareStateRequest
  ): Promise<GetDareStateResponse> {
    try {
      const tokenMint = new PublicKey(request.tokenMint);
      const [dareStatePDA] = await findDareStatePDA(tokenMint);

      let dareStateAccount;
      try {
        dareStateAccount = await (this.program.account as any).dare.fetch(
          dareStatePDA
        );
      } catch (fetchError) {
        // If account doesn't exist on-chain, try to return database-only data
        console.warn(`[getDareState] Dare account not found on-chain for ${tokenMint.toString()}, attempting database fallback`);

        const dareRecord = await prisma.dare.findUnique({
          where: { mint: tokenMint.toString() }
        });

        if (!dareRecord) {
          return {
            success: false,
            error: `Account does not exist or has no data ${tokenMint.toString()}`
          };
        }

        // Return database-only response
        console.log(`[getDareState] Returning database-only data for ${tokenMint.toString()}`);

        // Fetch only active and non-rejected streams for this dare
        const streamRecords = await prisma.liveStream.findMany({
          where: {
            dareMint: tokenMint.toString(),
            active: true, // Current attempt
            isRejected: false // Not rejected by admin
          } as any, // Type assertion to handle isRejected field
          orderBy: {
            createdAt: "desc"
          }
        });

        // Get submitters array from database
        const submitters = [dareRecord.submitter0, dareRecord.submitter1, dareRecord.submitter2];

        // Create a map of streams by wallet address
        const streamsByWallet = new Map<string, any>();
        streamRecords.forEach((stream) => {
          if (stream.playerWallet) {
            streamsByWallet.set(stream.playerWallet, stream);
          }
        });

        // Align streams with submitters array
        const streamDataArray = submitters.map((submitterWallet, slotIndex) => {
          if (!submitterWallet) {
            return null;
          }

          const stream = streamsByWallet.get(submitterWallet);
          if (!stream) {
            return null;
          }

          return {
            muxId: stream.muxId,
            playbackId: stream.playbackId,
            playerWallet: stream.playerWallet,
            slotIndex,
            isActive: stream.active,
            status: stream.status,
            recording: stream.assetId && stream.assetPlaybackId
              ? {
                  assetId: stream.assetId,
                  playbackId: stream.assetPlaybackId,
                  playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
                  duration: stream.assetDuration,
                  recordedAt: stream.assetCreatedAt,
                }
              : null,
          };
        });

        const dbDare = {
          ipfsCid: dareRecord.cid || null,
          hasActiveStream: streamRecords.some(s => s.active),
          streams: streamDataArray,
          attemptability: dareRecord.attemptability || "public",
          isFeatured: (dareRecord as { isFeatured?: boolean }).isFeatured || false,
          isDisabled: (dareRecord as { isDisabled?: boolean }).isDisabled || false,
        };

        return {
          success: true,
          dareState: {
            creator: dareRecord.creator,
            payoutAmount: dareRecord.payoutLamports.toString(),
            dareStatus: dareRecord.status,
            tradeStatus: dareRecord.tradeStatus,
            isTokenless: dareRecord.isTokenless || false,
            tokenProgram: dareRecord.tokenProgram,
            createdAt: Math.floor(dareRecord.createdAt.getTime() / 1000).toString(),
            isBlocked: dareRecord.isBlocked,
            tokenMint: tokenMint.toString(),
            submitters: [dareRecord.submitter0, dareRecord.submitter1, dareRecord.submitter2],
            openTimestamp: Math.floor(dareRecord.openTimestamp.getTime() / 1000).toString(),
            openDuration: dareRecord.openDuration.toString(),
            hasExpired: false, // Can't determine without blockchain data
            availableSlots: [dareRecord.submitter0, dareRecord.submitter1, dareRecord.submitter2].filter(s => s === null).length,
            submissions: [], // Would need separate query if needed
            dbDare, // Add database dare information (matches normal return structure)
          }
        };
      }

      // Use current Unix timestamp in seconds
      const currentTimeSeconds = Math.floor(Date.now() / 1000);
      const currentTime = BigInt(currentTimeSeconds);

      // Convert account data to BigInt explicitly
      const openTimestamp = BigInt(dareStateAccount.openTimestamp.toString());
      const openDuration = BigInt(dareStateAccount.openDuration.toString());
      const expirationTime = openTimestamp + openDuration;

      // Check expiration
      const hasExpired = currentTime > expirationTime;

      // Debug logging with detailed information
      console.log("[getDareState] Expiration calculation DETAILED:", {
        tokenMint: tokenMint.toString(),
        // Raw values
        rawOpenTimestamp: dareStateAccount.openTimestamp.toString(),
        rawOpenDuration: dareStateAccount.openDuration.toString(),
        rawCurrentTime: currentTimeSeconds,
        // BigInt values as strings
        openTimestamp: openTimestamp.toString(),
        openDuration: openDuration.toString(),
        currentTime: currentTime.toString(),
        expirationTime: expirationTime.toString(),
        // Calculation
        hasExpired,
        isExpiredCheck: `${currentTime.toString()} > ${expirationTime.toString()} = ${hasExpired}`,
        // Human readable
        currentTimeDate: new Date(currentTimeSeconds * 1000).toISOString(),
        expirationTimeDate: new Date(
          Number(expirationTime) * 1000
        ).toISOString(),
        timeRemaining: Number(expirationTime - currentTime),
        timeRemainingHours: Number(expirationTime - currentTime) / 3600,
      });

      const submitters = formatSubmittersArray(dareStateAccount.submitters);
      // CRITICAL: Keep null values in submitters array to preserve slot indexing
      // Frontend needs submitters[0], submitters[1], submitters[2] to match playerSlot values
      const availableSlots = submitters.filter((s) => s === null).length;

      // Fetch submission data with stream recordings from database
      let submissions: any[] = [];
      const dareStatus = formatDareStatusFromAnchor(
        dareStateAccount.dareStatus
      );

      try {
        console.log(
          `[getDareState] Querying submissions with streams for dare: ${tokenMint.toString()}`
        );

        // Fetch all submissions for this dare
        const submissionData = await prisma.dareSubmission.findMany({
          where: {
            dareMint: tokenMint.toString(),
          },
          orderBy: {
            submittedAt: "asc",
          },
        });

        // Fetch all active, non-rejected streams for this dare
        const streamData = await prisma.liveStream.findMany({
          where: {
            dareMint: tokenMint.toString(),
            active: true,
            isRejected: false
          } as any, // Type assertion to handle isRejected field
        });

        console.log(
          `[getDareState] Found ${submissionData.length} submissions and ${streamData.length} streams`
        );

        if (submissionData.length > 0) {
          // Create a map of streams by playerWallet for fast lookup
          const streamsByWallet = new Map<string, any>();
          streamData.forEach((stream) => {
            if (stream.playerWallet) {
              streamsByWallet.set(stream.playerWallet, stream);
            }
          });

          // Map submissions and attach their stream/recording data
          submissions = submissionData.map((submission) => {
            const stream = streamsByWallet.get(submission.submitterWallet);

            // Build recording data if stream has asset ready
            const recording =
              stream?.assetId && stream?.assetPlaybackId
                ? {
                    assetId: stream.assetId,
                    playbackId: stream.assetPlaybackId,
                    playbackUrl: `https://stream.mux.com/${stream.assetPlaybackId}.m3u8`,
                    duration: stream.assetDuration,
                    recordedAt: stream.assetCreatedAt,
                  }
                : null;

            // Build stream data if available
            const streamInfo = stream
              ? {
                  muxId: stream.muxId,
                  playbackId: stream.playbackId,
                  isActive: stream.status === "active", // Use real-time status instead of permanent active flag
                  status: stream.status, // Include the raw status (idle/active/connected/disconnected/recording)
                  recording, // Include recording in stream info
                }
              : null;

            return {
              id: submission.id,
              dareMint: submission.dareMint,
              submitterWallet: submission.submitterWallet,
              submitterSlot: submission.submitterSlot,
              proofUrl: submission.proofUrl || undefined,
              proofIpfsCid: submission.proofIpfsCid || undefined,
              description: submission.description || undefined,
              status: submission.status,
              moderatorNotes: submission.moderatorNotes || undefined,
              reviewedBy: submission.reviewedBy || undefined,
              reviewedAt: submission.reviewedAt?.toISOString() || undefined,
              submittedAt: submission.submittedAt.toISOString(),
              updatedAt: submission.updatedAt.toISOString(),
              stream: streamInfo, // Add stream data to submission
            };
          });

          console.log(
            `[getDareState] Successfully mapped ${submissionData.length} submissions with stream data`
          );
          console.log(
            `[getDareState] Submissions with recordings:`,
            submissions.filter((s) => s.stream?.recording).length
          );
        } else {
          console.log(
            `[getDareState] No submissions found for dare ${tokenMint.toString()}`
          );
        }
      } catch (dbError) {
        console.warn(
          "[getDareState] Failed to fetch submission data:",
          dbError
        );
        // Continue without submission data if database query fails
      }

      // Fetch dare data from database for IPFS and stream information
      let dbDare: any = null;
      try {
        console.log(
          `[getDareState] Querying database dare for: ${tokenMint.toString()}`
        );

        // Query dare record
        const dareRecord = await prisma.dare.findUnique({
          where: {
            mint: tokenMint.toString(), // Use 'mint' not 'tokenMint'
          },
        });

        // Query streams for this dare:
        // 1. Active (non-rejected) streams (current attempts)
        // 2. Streams for playerWallets in submissions (even if inactive) as long as not rejected
        // This ensures submitted streams are included for playback
        // Note: Query streams even if no dareRecord exists (streams might exist without dare record)
        
        // Get list of submitter wallets from submissions
        const submitterWallets = submissions
          .map((sub) => sub.submitterWallet)
          .filter((wallet): wallet is string => !!wallet);

        console.log(`[getDareState] Fetching streams:`, {
          dareMint: tokenMint.toString(),
          submitterWallets: submitterWallets.length,
          submitterWalletsList: submitterWallets,
          hasDareRecord: !!dareRecord,
        });

        // Build where clause: active streams OR streams for submitted wallets
        const whereClause: any = {
          dareMint: tokenMint.toString(),
          isRejected: false, // Never include rejected streams
        };

        // If there are submissions, include streams for those wallets even if inactive
        if (submitterWallets.length > 0) {
          whereClause.OR = [
            { active: true }, // Active streams (current attempts)
            {
              active: false,
              playerWallet: { in: submitterWallets }, // Inactive streams for submitted wallets
            },
          ];
        } else {
          // No submissions yet, only get active streams
          whereClause.active = true;
        }

        const streamRecords = await prisma.liveStream.findMany({
          where: whereClause,
          orderBy: {
            createdAt: "desc", // Most recent first
          },
        });

        console.log(`[getDareState] Stream query result:`, {
          dareMint: tokenMint.toString(),
          foundStreams: streamRecords.length,
          activeStreams: streamRecords.filter((s) => s.active).length,
          inactiveStreams: streamRecords.filter((s) => !s.active).length,
          playerWallets: streamRecords.map((s) => s.playerWallet),
          streamsWithAssets: streamRecords.filter((s) => s.assetId && s.assetPlaybackId).length,
          streamDetails: streamRecords.map((s) => ({
            muxId: s.muxId,
            playerWallet: s.playerWallet,
            streamType: s.streamType,
            active: s.active,
            assetId: s.assetId,
            assetPlaybackId: s.assetPlaybackId,
            uploadId: s.uploadId,
            status: s.status,
          })),
        });

        // Build dbDare object whether we have dare record or not (for streams without dare records)
        if (dareRecord || streamRecords.length > 0) {
          console.log(`[getDareState] Building dbDare object:`, {
            hasDareRecord: !!dareRecord,
            hasStreamRecords: streamRecords.length > 0,
            cid: dareRecord?.cid,
          });

          // Create a map of streams by wallet address for alignment with submitters array
          // Since streamRecords is ordered by createdAt DESC, we only keep the first (most recent) stream per wallet
          const streamsByWallet = new Map<string, any>();
          streamRecords.forEach((stream) => {
            if (stream.playerWallet) {
              // Only set if wallet not already in map (to keep the most recent stream)
              // Since we're ordered by createdAt DESC, first stream for each wallet is the most recent
              if (!streamsByWallet.has(stream.playerWallet)) {
                streamsByWallet.set(stream.playerWallet, stream);
              }
            }
          });

          // Align streams with submitters array (submitters[0], submitters[1], submitters[2])
          // This ensures streams array matches the order and structure of submitters
          const streamDataArray = submitters.map((submitterWallet, slotIndex) => {
            // If slot is empty (null), return null
            if (!submitterWallet) {
              return null;
            }

            // Find the active stream for this submitter
            const stream = streamsByWallet.get(submitterWallet);

            // If no stream found for this submitter, return null
            if (!stream) {
              return null;
            }

            // Log asset fields for debugging (for both uploads and live streams)
            const hasAsset = !!(stream.assetId && stream.assetPlaybackId);
            if (hasAsset || stream.streamType === 'upload' || stream.uploadId) {
              console.log(`[getDareState] Stream asset check:`, {
                muxId: stream.muxId,
                uploadId: stream.uploadId,
                playerWallet: stream.playerWallet?.slice(0, 8),
                assetId: stream.assetId,
                assetPlaybackId: stream.assetPlaybackId,
                assetDuration: stream.assetDuration,
                assetCreatedAt: stream.assetCreatedAt,
                hasAsset,
                active: stream.active,
                status: stream.status,
                slotIndex,
                streamType: stream.streamType,
                willIncludeRecording: hasAsset
              });
            }

            return {
              muxId: stream.muxId,
              playbackId: stream.playbackId,
              playerWallet: stream.playerWallet,
              slotIndex, // The position in submitters array (0, 1, or 2)
              streamKey: stream.streamKey,
              streamType: stream.streamType, // Stream type: 'internal' (browser) or 'external' (OBS) or 'upload'
              active: stream.active, // Boolean: true = not submitted, false = submitted
              isActive: stream.active, // Keep for backwards compatibility (use active field, not status)
              status: stream.status, // String: idle/connected/active/disconnected/recording/pending (Mux connection state)
              mux: {
                id: stream.muxId,
                playbackId: stream.playbackId,
              },
              livepeer: {
                streamKey: stream.streamKey,
              },
              // NOTE: recording field is deprecated - use vods array instead
              // Keeping for backwards compatibility but vods array is the primary source
              recording: null, // Removed - use vods array instead
            };
          });

          // Fetch all VODs (recordings) for all streams in parallel
          const allMuxIds = streamDataArray
            .filter((s): s is NonNullable<typeof s> => s !== null)
            .map((s) => s.muxId);

          let vodsByMuxId = new Map<string, any[]>();
          
          if (allMuxIds.length > 0) {
            try {
              console.log(`[getDareState] Fetching VODs for ${allMuxIds.length} stream(s)...`);
              
              const allVods = await prisma.streamRecording.findMany({
                where: {
                  muxLiveStreamId: { in: allMuxIds }
                },
                orderBy: {
                  createdAt: 'asc' // Oldest first (part 1, part 2, etc.)
                }
              });

              // Group VODs by muxLiveStreamId
              allVods.forEach((vod) => {
                if (!vodsByMuxId.has(vod.muxLiveStreamId)) {
                  vodsByMuxId.set(vod.muxLiveStreamId, []);
                }
                vodsByMuxId.get(vod.muxLiveStreamId)!.push({
                  muxAssetId: vod.muxAssetId,
                  playbackId: vod.playbackId,
                  playbackUrl: vod.playbackId ? `https://stream.mux.com/${vod.playbackId}.m3u8` : null,
                  status: vod.status,
                  duration: vod.duration,
                  maxStoredFrameRate: vod.maxStoredFrameRate,
                  maxStoredResolution: vod.maxStoredResolution,
                  aspectRatio: vod.aspectRatio,
                  createdAt: vod.createdAt?.toISOString() || null,
                  muxCreatedAt: vod.muxCreatedAt?.toISOString() || null,
                  muxUpdatedAt: vod.muxUpdatedAt?.toISOString() || null,
                });
              });

              console.log(`[getDareState] Found ${allVods.length} VOD(s) across ${vodsByMuxId.size} stream(s)`);
              
              // Fallback: For streams without VODs in StreamRecording, check LiveStream table for asset data
              // Use streamRecords (from database) to find matching streams
              streamRecords.forEach((streamRecord) => {
                if (!streamRecord.muxId) return;
                
                const existingVods = vodsByMuxId.get(streamRecord.muxId) || [];
                
                // If no VODs found in StreamRecording, check LiveStream row for assetId/assetPlaybackId
                if (existingVods.length === 0 && streamRecord.assetId && streamRecord.assetPlaybackId) {
                  console.log(`[getDareState] Creating fallback VOD from LiveStream asset for stream ${streamRecord.muxId}`);
                  
                  // Create fallback VOD object from LiveStream asset data
                  const fallbackVod = {
                    muxAssetId: streamRecord.assetId,
                    playbackId: streamRecord.assetPlaybackId,
                    playbackUrl: `https://stream.mux.com/${streamRecord.assetPlaybackId}.m3u8`,
                    status: "ready", // Assume ready if it exists
                    duration: streamRecord.assetDuration,
                    maxStoredFrameRate: null,
                    maxStoredResolution: null,
                    aspectRatio: null,
                    createdAt: streamRecord.assetCreatedAt?.toISOString() || null,
                    muxCreatedAt: streamRecord.assetCreatedAt?.toISOString() || null,
                    muxUpdatedAt: streamRecord.assetCreatedAt?.toISOString() || null,
                  };
                  
                  vodsByMuxId.set(streamRecord.muxId, [fallbackVod]);
                  console.log(`[getDareState] Created fallback VOD for stream ${streamRecord.muxId}`);
                }
              });
            } catch (vodError) {
              console.warn(`[getDareState] Failed to fetch VODs:`, vodError);
              // Continue without VODs if fetch fails
            }
          }

          // Add vods array to each stream
          const streamsWithVods = streamDataArray.map((stream) => {
            if (!stream) return null;
            
            const vods = vodsByMuxId.get(stream.muxId) || [];
            
            return {
              ...stream,
              vods, // Add VODs array to each stream
            };
          });

          dbDare = {
            ipfsCid: dareRecord?.cid || null,
            hasActiveStream: streamRecords.some(s => s.active), // Boolean: true = stream slot still available (not submitted)
            streams: streamsWithVods, // All streams for multi-slot support (with VODs)
            attemptability: dareRecord?.attemptability || "public", // 'public' or 'private'
            isFeatured: (dareRecord as { isFeatured?: boolean } | undefined)?.isFeatured || false, // Featured dare flag
            isDisabled: (dareRecord as { isDisabled?: boolean } | undefined)?.isDisabled || false, // Disabled dare flag
          };

         
        } else {
          console.log(
            `[getDareState] No database dare or stream found for: ${tokenMint.toString()}`
          );
        }
      } catch (dbError) {
        console.warn("[getDareState] Failed to fetch database dare:", dbError);
        // Continue without database dare data if query fails
      }

      return {
        success: true,
        dareState: {
          creator: dareStateAccount.creator.toString(),
          payoutAmount: dareStateAccount.payoutAmount.toString(),
          dareStatus,
          tradeStatus: formatTradeStatusFromAnchor(
            dareStateAccount.tradeStatus
          ),
          isTokenless: dareStateAccount.isTokenless,
          tokenProgram: dareStateAccount.tokenProgram.toString(),
          createdAt: dareStateAccount.createdAt.toString(),
          isBlocked: dareStateAccount.isBlocked,
          tokenMint: dareStateAccount.tokenMint.toString(),
          submitters: submitters, // CRITICAL: Keep nulls to preserve slot indexing (submitters[i] = slot i)
          openTimestamp: dareStateAccount.openTimestamp.toString(),
          openDuration: dareStateAccount.openDuration.toString(),
          hasExpired,
          availableSlots,
          submissions,
          dbDare, // Add database dare information
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
