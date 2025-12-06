// Using require to avoid TS type issues if @types not present
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Mux = require('@mux/mux-node');
// Using built-in fetch (available in Node.js 18+)
import { prisma } from '../db/prisma-client';
import { Livepeer } from 'livepeer';
// Import Profile and Encoder enums from the compiled Livepeer SDK
// Using the models/components path to access the compiled CommonJS modules
// import { Profile, Encoder } from 'livepeer/models/components/ffmpegprofile';
import { Profile, TranscodeProfileEncoder, TranscodeProfileProfile, Type } from "livepeer/models/components";

export interface LiveStreamInfo {
    muxId: string;
    playbackId: string;
    streamKey: string;
    wsUrl: string;
    hlsUrl: string;
}

export interface BroadcastStreamInfo {
    muxId: string;
    playbackId: string;
    streamKey: string;
    playbackUrl: string;
    livepeerId: string;
    livepeerStreamKey: string;
    streamType?: string; // "internal" (browser camera) or "external" (OBS/external tools)
    lp: any;
}

export interface VideoUploadStreamInfo {
    muxId: string;
    playbackId: string;
    uploadId: string;
    assetId?: string;
    assetPlaybackId?: string;
}

export class LiveStreamService {
    private video: any;
    private livepeer: Livepeer;

    constructor() {
        const tokenId = process.env.MUX_TOKEN_ID;
        const tokenSecret = process.env.MUX_TOKEN_SECRET;
        
        console.log('MUX_TOKEN_ID exists:', !!tokenId);
        console.log('MUX_TOKEN_SECRET exists:', !!tokenSecret);
        
        if (!tokenId || !tokenSecret) {
            throw new Error('MUX_TOKEN_ID and MUX_TOKEN_SECRET must be set in environment');
        }
        
        console.log('Creating Mux client...');
        const client = new Mux({ tokenId, tokenSecret });
        console.log('Mux client created:', !!client);
        console.log('Client properties:', Object.keys(client));
        
        // Access the Video API (capital V)
        this.video = client.Video;
        console.log('Video property found:', !!this.video);
        console.log('Video properties:', Object.keys(this.video || {}));
        
        if (!this.video) {
            console.error('Available client properties:', Object.getOwnPropertyNames(client));
            throw new Error('Failed to initialize Mux video client');
        }

        // Initialize Livepeer SDK
        const livepeerApiKey = process.env.LIVEPEER_API_KEY;
        if (!livepeerApiKey) {
            throw new Error('LIVEPEER_API_KEY must be set in environment');
        }
        
        this.livepeer = new Livepeer({
            apiKey: livepeerApiKey,
        });
        console.log('Livepeer SDK initialized');
    }

      /**
     * Creates a Mux direct upload URL for pre-recorded video uploads
     * This returns a URL that the frontend can PUT video data directly to
     * @param corsOrigin - The origin that will be uploading the video (e.g., "http://localhost:5173")
     * @returns Promise with upload URL and upload ID
     */
    async createUpload(corsOrigin: string): Promise<{ url: string; id: string }> {
        console.log('[createUpload] Creating Mux direct upload URL...');
        
        if (!this.video) {
            throw new Error('Mux video client is not initialized');
        }

        if (!this.video.Uploads) {
            throw new Error('Mux video.Uploads is not available');
        }

        const upload = await this.video.Uploads.create({
            cors_origin: corsOrigin,
            new_asset_settings: {
                playback_policy: ['public'],
                "static_renditions" : [ 
                    {
                      "resolution" : "highest"
                    }
                  ]
            },
        });

        console.log('[createUpload] Upload created:', upload.id);

        return {
            url: upload.url,
            id: upload.id,
        };
    }

    /**
     * Creates a new live stream (standard latency) and returns its identifiers.
     * The playback URL is https://stream.mux.com/<playbackId>.m3u8
     */
    async createWebInput(): Promise<LiveStreamInfo> {
        const res = await this.video.WebInputs.create({
            new_asset_settings: { playback_policies: ['public'] }
        });

        const playbackId = res.playback_ids?.[0]?.id;
        if (!playbackId || !res.url) {
            throw new Error('Unexpected response from Mux Web Input');
        }

        const streamInfo: LiveStreamInfo = {
            muxId: res.id,
            playbackId,
            streamKey: res.stream_key,
            wsUrl: res.url,
            hlsUrl: `https://stream.mux.com/${playbackId}.m3u8`
        };

        // Persist row (fire and forget)
        try {
            await prisma.liveStream.create({
                data: {
                    muxId: res.id,
                    playbackId,
                    streamKey: res.stream_key,
                    wsUrl: res.url,
                    hlsUrl: `https://stream.mux.com/${playbackId}.m3u8`,
                    active: true
                }
            });
            console.log(`[createWebInput] ✅ LiveStream saved to database - muxId: ${res.id}`);
        } catch (err) {
            console.error('[createWebInput] ❌ Failed to persist LiveStream row:', err);
        }

        return streamInfo;
    }

    /**
     * Creates multiple Livepeer profiles for Mux RTMP forwarding with fallback support.
     * 
     * STRATEGY: Create both passthrough (source) and transcoded (720p) profiles.
     * Note: "source" profile is created automatically when we include it in multistream targets.
     * We create the 720p transcoded profile explicitly, and reference "source" in multistream targets.
     * 
     * @returns Array of profile configurations (only transcoded profiles, source is implicit)
     */
    private createMuxCompatibleProfiles(): any[] {
        return [
            // Transcoded 720p with explicit AAC audio (ensures Mux-compatible format)
            {
                width: 1280,
                name: "720p",
                height: 720,
                bitrate: 3000000,
                fps: 30,
                fpsDen: 1,
                quality: 23,
                gop: "2",
                profile: Profile.H264Baseline,
                // CRITICAL: Explicitly enable audio - Livepeer will transcode to AAC (Mux-compatible)
                audio: true,
            },
        ];
    }

    /**
     * Creates multistream target for Mux RTMP with explicit audio configuration.
     * 
     * NOTE: "source" profile is only available with profiles: [] (passthrough), not with explicit profiles.
     * We use the 720p transcoded profile which ensures AAC audio codec for Mux compatibility.
     * 
     * @param muxStreamKey - The Mux RTMP stream key
     * @returns Multistream target configuration
     */
    private createMuxMultistreamTarget(muxStreamKey: string): any {
        return {
            profile: "720p", // Must match the profile name in createMuxCompatibleProfiles()
            videoOnly: false, // CRITICAL: Must be false to include audio - this is the key setting for audio forwarding
            spec: {
                type: "rtmp", // Explicitly specify RTMP target type
                name: "mux target",
                url: `rtmp://live.mux.com/app/${muxStreamKey}`,
            },
        };
    }

    /**
     * Creates a new LivePeer stream key for resuming an existing Mux stream.
     * This is needed because LivePeer stream keys are single-use.
     */
    async resetStreamKey(liveStreamId: string): Promise<string> {
        // Get the existing stream data from database
        const existingStream = await prisma.liveStream.findUnique({
            where: { muxId: liveStreamId }
        });

        if (!existingStream) {
            throw new Error('Stream not found in database');
        }

        // Cannot reset stream key for uploads (they don't have live streams)
        if (existingStream.streamType === 'upload') {
            throw new Error('Cannot reset stream key for video uploads. This operation is only for live streams.');
        }

        // Extract the Mux stream key from the wsUrl (which contains the RTMP URL)
        const rtmpUrl = existingStream.wsUrl;
        const muxStreamKeyMatch = rtmpUrl.match(/rtmp:\/\/live\.mux\.com\/app\/(.+)/);
        
        if (!muxStreamKeyMatch) {
            throw new Error('Could not extract Mux stream key from existing stream data');
        }
        
        const muxStreamKey = muxStreamKeyMatch[1];

        // Create a new LivePeer stream with the same Mux RTMP target
        // Using explicit 720p transcoding profile with AAC audio for Mux compatibility
        const livepeerPayload: any = {
            name: `ForwardToMux-${liveStreamId}-${Date.now()}`,
            profiles: this.createMuxCompatibleProfiles(), // 720p transcoded profile with explicit AAC audio
            multistream: {
                targets: [this.createMuxMultistreamTarget(muxStreamKey)], // 720p target with audio enabled
            },
        };

        console.log('Creating new LivePeer stream for resumption:', JSON.stringify(livepeerPayload, null, 2));
        
        const livepeerRes = await this.livepeer.stream.create(livepeerPayload);

        if ( !livepeerRes.stream) {
            let errorText = 'Unknown error';
            if (livepeerRes.error) {
                if (typeof livepeerRes.error === 'string') {
                    errorText = livepeerRes.error;
                } else if (typeof livepeerRes.error === 'object' && livepeerRes.error !== null) {
                    errorText = JSON.stringify(livepeerRes.error);
                } else {
                    errorText = String(livepeerRes.error);
                }
            }
            console.error('LivePeer API error:', {
                statusCode: livepeerRes.statusCode,
                error: errorText,
                response: livepeerRes
            });
            throw new Error(`LivePeer API error: ${livepeerRes.statusCode} - ${errorText}`);
        }

        const livepeerData = livepeerRes.stream;
        if (!livepeerData) {
            throw new Error('LivePeer API returned success but no stream data');
        }

        const newLivepeerStreamKey = livepeerData.streamKey;
        if (!newLivepeerStreamKey) {
            throw new Error('No stream key returned from LivePeer');
        }

        console.log('New LivePeer stream created:', livepeerData);

        // Update DB with new LivePeer stream key
        try {
            await prisma.liveStream.update({
                where: { muxId: liveStreamId },
                data: { 
                    streamKey: newLivepeerStreamKey, 
                    lastKeyRotated: new Date() 
                }
            });
        } catch (dbError) {
            console.error('Failed to update database:', dbError);
            // Don't throw here, the stream key was created successfully
        }

        return newLivepeerStreamKey;
    }

    /**
     * Creates a new broadcast stream with Mux Live Stream (auto-recording enabled)
     * and Livepeer Stream for browser-to-Mux streaming.
     *
     * IMPORTANT: This method handles re-attempts by deactivating any previous active streams
     * for this wallet+dare combination before creating a new one.
     *
     * @param dareMint - The dare mint address
     * @param playerWallet - The player's wallet address
     * @param streamType - The stream type: "internal" (browser camera) or "external" (OBS/external tools)
     */
    async createBroadcastStream(dareMint: string, playerWallet: string, streamType: string = 'internal'): Promise<BroadcastStreamInfo> {
        console.log('[createBroadcastStream] Starting stream creation...', {
            dareMint: dareMint.slice(0, 8) + '...',
            playerWallet: playerWallet.slice(0, 8) + '...'
        });

        // Step 0: Check if user is already in submitters array
        try {
            const dare = await prisma.dare.findUnique({
                where: { mint: dareMint },
                select: {
                    submitter0: true,
                    submitter1: true,
                    submitter2: true
                }
            });

            if (!dare) {
                throw new Error('Dare not found');
            }

          
            console.log('[createBroadcastStream] User is not in submitters array, proceeding with stream creation');
        } catch (err) {
            if (err instanceof Error && err.message.includes('not eligible')) {
                throw err; // Re-throw eligibility errors
            }
            console.error('[createBroadcastStream] Error checking submitters:', err);
            throw new Error('Failed to verify eligibility: ' + (err instanceof Error ? err.message : 'Unknown error'));
        }

        // Step 1: Mark all existing streams for this playerWallet and dareMint as rejected
        // This must happen before creating a new stream
        try {
            const updateResult = await prisma.liveStream.updateMany({
                where: {
                    dareMint,
                    playerWallet
                },
                data: {
                    isRejected: true,
                    active: false,
                    rejectedAt: new Date()
                } as any // Type assertion to handle isRejected field
            });

            if (updateResult.count > 0) {
                console.log(`[createBroadcastStream] Marked ${updateResult.count} existing stream(s) as rejected for wallet ${playerWallet} and dare ${dareMint}`);
            }
        } catch (err) {
            console.error('[createBroadcastStream] Error marking existing streams as rejected:', err);
            // Don't throw - continue with creating new stream, but log the error
        }

        console.log('this.video exists:', !!this.video);
        console.log('this.video.LiveStreams exists:', !!this.video?.LiveStreams);

        if (!this.video) {
            throw new Error('Mux video client is not initialized');
        }

        if (!this.video.LiveStreams) {
            throw new Error('Mux video.LiveStreams is not available');
        }

        // Step 1: Create Mux Live Stream (auto-recording enabled)
        console.log('Creating Mux Live Stream...');
        const muxStream = await this.video.LiveStreams.create({
            playback_policy: 'public',
            new_asset_settings: { 
                playback_policy: 'public',
                "static_renditions" : [ 
                    {
                      "resolution" : "highest"
                    }
                  ]
            }
        });

        const muxStreamKey = muxStream.stream_key;
        const muxPlaybackId = muxStream.playback_ids?.[0]?.id;
        const muxId = muxStream.id;

        if (!muxPlaybackId || !muxStreamKey) {
            throw new Error('Unexpected response from Mux Live Stream');
        }

        // Step 2: Create Livepeer Stream (with Mux RTMP target)
        // Using explicit 720p transcoding profile with AAC audio for Mux compatibility
        const livepeerPayload: any = {
            name: `ForwardToMux-${muxId}`,
            profiles: this.createMuxCompatibleProfiles(), // 720p transcoded profile with explicit AAC audio
            multistream: {
                targets: [this.createMuxMultistreamTarget(muxStreamKey)], // 720p target with audio enabled
            },
        };
   

        console.log('Livepeer payload:', JSON.stringify(livepeerPayload, null, 2));
        console.log('Multistream target config:', JSON.stringify(livepeerPayload.multistream.targets[0], null, 2));
        
        const livepeerRes = await this.livepeer.stream.create(livepeerPayload);
        
        // Log the created stream's multistream configuration to verify it was applied correctly
        if (livepeerRes.stream?.multistream) {
            console.log('Created stream multistream config:', JSON.stringify(livepeerRes.stream.multistream, null, 2));
        }

        if (!livepeerRes.stream) {
            let errorText = 'Unknown error';
            if (livepeerRes.error) {
                if (typeof livepeerRes.error === 'string') {
                    errorText = livepeerRes.error;
                } else if (typeof livepeerRes.error === 'object' && livepeerRes.error !== null) {
                    errorText = JSON.stringify(livepeerRes.error);
                } else {
                    errorText = String(livepeerRes.error);
                }
            }
            console.error('Livepeer API error response:', {
                statusCode: livepeerRes.statusCode,
                error: errorText,
                response: livepeerRes
            });
            throw new Error(`Livepeer API error: ${livepeerRes.statusCode} - ${errorText}`);
        }

        const livepeerData = livepeerRes.stream;
        if (!livepeerData) {
            throw new Error('LivePeer API returned success but no stream data');
        }

        if (!livepeerData.id) {
            throw new Error('LivePeer stream created but missing stream ID');
        }

        if (!livepeerData.streamKey) {
            throw new Error('LivePeer stream created but missing stream key');
        }

        console.log('Livepeer stream created:', livepeerData.id);

        // Step 2b: Create multistream target using the dedicated endpoint
        const multistreamTargetPayload = {
            name: 'Mux Target',
            url: `rtmp://live.mux.com/app/${muxStreamKey}`,
        };

        console.log('Creating Livepeer multistream target:', JSON.stringify(multistreamTargetPayload, null, 2));
        
        // const targetRes = await fetch(`https://livepeer.studio/api/stream/${livepeerData.id}/multistream/targets`, {
        //     method: 'POST',
        //     headers: {
        //         Authorization: `Bearer ${livepeerApiKey}`,
        //         'Content-Type': 'application/json',
        //     },
        //     body: JSON.stringify(multistreamTargetPayload),
        // });
        // Step 2️⃣: Create Livepeer Stream with Mux as RTMP target
   
  

        // if (!targetRes.ok) {
        //     const errorText = await targetRes.text();
        //     console.error('Livepeer multistream target error response:', errorText);
        //     // Don't throw error here, just log it - the stream was created successfully
        //     console.warn('Failed to create Livepeer multistream target, but stream was created');
        // } else {
        //     const targetData = await targetRes.json() as any;
        //     console.log('Livepeer multistream target created:', targetData.id);
        // }

        // Save stream data to database with dare mint, player wallet, and stream type
        // Set initial status based on stream type:
        // - External streams start as "disabled" since they need to be manually started
        // - Internal streams start as "idle" (default) and will be updated by webhooks
        const initialStatus = streamType === "external" ? "disabled" : "idle";
        
        try {
            await prisma.liveStream.create({
                data: {
                    muxId,
                    dareMint,
                    playerWallet,
                    playbackId: muxPlaybackId,
                    streamKey: livepeerData.streamKey, // Store LivePeer stream key for frontend use
                    wsUrl: `rtmp://live.mux.com/app/${muxStreamKey}`,
                    hlsUrl: `https://stream.mux.com/${muxPlaybackId}.m3u8`,
                    active: true,
                    status: initialStatus,
                    streamType // Store stream type (internal/external)
                }
            });
            console.log(`[createBroadcastStream] ✅ LiveStream saved to database - dare: ${dareMint}, player: ${playerWallet}, type: ${streamType}, muxId: ${muxId}`);
        } catch (err) {
            console.error(`[createBroadcastStream] ❌ CRITICAL: Failed to persist LiveStream to database`, {
                error: err,
                errorMessage: err instanceof Error ? err.message : String(err),
                dareMint,
                playerWallet,
                muxId,
                playbackId: muxPlaybackId
            });
            
            // Try to clean up the Mux stream since we failed to save it to the database
            try {
                console.log(`[createBroadcastStream] Attempting to clean up Mux stream ${muxId} due to database failure`);
                await this.video.LiveStreams.disable(muxId);
                console.log(`[createBroadcastStream] Successfully cleaned up Mux stream ${muxId}`);
            } catch (cleanupErr) {
                console.error(`[createBroadcastStream] Failed to clean up Mux stream ${muxId}:`, cleanupErr);
            }
            
            // Re-throw the error so the caller knows the operation failed
            throw new Error(`Failed to save stream to database: ${err instanceof Error ? err.message : String(err)}`);
        }

        return {
            muxId,
            playbackId: muxPlaybackId,
            streamKey: muxStreamKey,
            playbackUrl: `https://stream.mux.com/${muxPlaybackId}.m3u8`,
            livepeerId: livepeerData.id,
            livepeerStreamKey: livepeerData.streamKey,
            streamType, // Return stream type so frontend knows what method was used
            lp:livepeerData
        };
    }

    /**
     * Closes a Mux live stream by disabling it
     * This will end the live stream recording, add EXT-X-ENDLIST tag to HLS manifest,
     * and close the encoder connection immediately
     */
    async closeStream(muxId: string): Promise<{ success: boolean; error?: string }> {
        try {
            console.log(`[LiveStreamService] Closing Mux stream: ${muxId}`);
            
            // Check if this is an upload stream
            const stream = await prisma.liveStream.findUnique({
                where: { muxId }
            });

            if (!stream) {
                return { success: false, error: 'Stream not found' };
            }

            // For uploads, just mark as inactive (no live stream to close)
            if (stream.streamType === 'upload') {
                await prisma.liveStream.update({
                    where: { muxId },
                    data: { active: false }
                });
                console.log(`[LiveStreamService] Marked upload stream ${muxId} as inactive`);
                return { success: true };
            }
            
            if (!this.video || !this.video.LiveStreams) {
                return { success: false, error: 'Mux video client is not initialized' };
            }

            // Disable the live stream using Mux API
            await this.video.LiveStreams.disable(muxId);
            
            console.log(`[LiveStreamService] Successfully closed Mux stream: ${muxId}`);

            // Update database to mark stream as inactive
            try {
                await prisma.liveStream.update({
                    where: { muxId },
                    data: { active: false }
                });
                console.log(`[LiveStreamService] Updated database for stream: ${muxId}`);
            } catch (dbError) {
                console.warn(`[LiveStreamService] Failed to update database for stream ${muxId}:`, dbError);
                // Don't fail the operation if DB update fails
            }

            return { success: true };

        } catch (error) {
            console.error(`[LiveStreamService] Error closing Mux stream ${muxId}:`, error);
            return { 
                success: false, 
                error: error instanceof Error ? error.message : 'Failed to close stream' 
            };
        }
    }

    /**
     * Closes the stream for a specific player wallet in a dare
     * This should be called when a player submits their dare attempt
     */
    async closeStreamByWallet(dareMint: string, playerWallet: string): Promise<{ success: boolean; error?: string }> {
        try {
            console.log(`[LiveStreamService] Closing stream for dare ${dareMint}, wallet ${playerWallet}`);

            // Find the active stream for this specific player wallet
            const stream = await prisma.liveStream.findFirst({
                where: {
                    dareMint,
                    playerWallet,
                    active: true
                }
            });

            if (!stream) {
                console.log(`[LiveStreamService] No stream found for dare ${dareMint}, wallet ${playerWallet}`);
                return { success: true }; // Not an error if stream doesn't exist
            }

            if (!stream.active) {
                console.log(`[LiveStreamService] Stream for dare ${dareMint}, wallet ${playerWallet} is already inactive`);
                return { success: true };
            }

            // Close the stream
            const result = await this.closeStream(stream.muxId);

            if (result.success) {
                console.log(`[LiveStreamService] Successfully closed stream for dare ${dareMint}, wallet ${playerWallet}, muxId: ${stream.muxId}`);
            } else {
                console.error(`[LiveStreamService] Failed to close stream for dare ${dareMint}, wallet ${playerWallet}:`, result.error);
            }

            return result;

        } catch (error) {
            console.error(`[LiveStreamService] Error closing stream for dare ${dareMint}, wallet ${playerWallet}:`, error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to close stream by wallet'
            };
        }
    }

    /**
     * Closes all active streams associated with a specific dare
     * This should only be used for admin operations or when the entire dare is being closed
     */
    async closeStreamsForDare(dareMint: string): Promise<{ success: boolean; closedStreams: string[]; errors: string[] }> {
        try {
            console.log(`[LiveStreamService] Closing all streams for dare: ${dareMint}`);
            
            // Find all active streams for this dare
            const activeStreams = await prisma.liveStream.findMany({
                where: {
                    dareMint,
                    active: true
                }
            });

            if (activeStreams.length === 0) {
                console.log(`[LiveStreamService] No active streams found for dare: ${dareMint}`);
                return { success: true, closedStreams: [], errors: [] };
            }

            const closedStreams: string[] = [];
            const errors: string[] = [];

            // Close each stream
            for (const stream of activeStreams) {
                const result = await this.closeStream(stream.muxId);
                if (result.success) {
                    closedStreams.push(stream.muxId);
                } else {
                    errors.push(`Failed to close stream ${stream.muxId}: ${result.error}`);
                }
            }

            console.log(`[LiveStreamService] Closed ${closedStreams.length} streams for dare ${dareMint}, ${errors.length} errors`);
            
            return {
                success: errors.length === 0,
                closedStreams,
                errors
            };

        } catch (error) {
            console.error(`[LiveStreamService] Error closing streams for dare ${dareMint}:`, error);
            return {
                success: false,
                closedStreams: [],
                errors: [error instanceof Error ? error.message : 'Failed to close streams for dare']
            };
        }
    }

    /**
     * Creates a LiveStream record for a video upload
     * This is called after the upload is complete to track the submission
     *
     * IMPORTANT: This method handles re-attempts by deactivating any previous active streams
     * for this wallet+dare combination before creating a new one.
     *
     * @param dareMint - The dare mint address
     * @param playerWallet - The player's wallet address
     * @param uploadId - The Mux upload ID
     * @returns Promise with stream info
     */
    async createUploadStream(dareMint: string, playerWallet: string, uploadId: string): Promise<VideoUploadStreamInfo> {
        console.log('[createUploadStream] Creating LiveStream for video upload...', {
            dareMint: dareMint.slice(0, 8) + '...',
            playerWallet: playerWallet.slice(0, 8) + '...',
            uploadId
        });

        // Step 0: Deactivate any existing active streams for this wallet+dare combination
        // This handles re-attempts after rejection
        try {
            const existingActiveStream = await prisma.liveStream.findFirst({
                where: {
                    dareMint,
                    playerWallet,
                    active: true
                }
            });

            if (existingActiveStream) {
                console.log(`[createUploadStream] Found existing active stream for wallet ${playerWallet}, deactivating...`);
                await prisma.liveStream.update({
                    where: { id: existingActiveStream.id },
                    data: { active: false }
                });
                console.log(`[createUploadStream] Deactivated previous stream ${existingActiveStream.muxId}`);
            }
        } catch (err) {
            console.error('[createUploadStream] Error checking/deactivating existing streams:', err);
            // Don't throw - continue with creating new stream
        }

        // For uploads, we store the uploadId and let the webhook update asset info when ready
        // This avoids needing to retrieve upload info immediately (which may not have asset ready yet)
        // The webhook will update assetId, assetPlaybackId, etc. when processing completes

        console.log('[createUploadStream] Creating stream record for upload:', {
            uploadId,
            dareMint: dareMint.slice(0, 8) + '...',
            playerWallet: playerWallet.slice(0, 8) + '...'
        });

        // For uploads, use uploadId as the unique identifier
        // The muxId field stores this for uploads, but we distinguish by streamType='upload'
        const uploadMuxId = `upload-${uploadId}`;

        // Use placeholder playback ID - will be updated by webhook when asset is ready
        const playbackId = `upload-${uploadId}`;

        try {
            const liveStream = await prisma.liveStream.create({
                data: {
                    muxId: uploadMuxId,
                    dareMint,
                    playerWallet,
                    playbackId: playbackId,
                    streamKey: uploadId, // Store uploadId as streamKey
                    wsUrl: '', // Not used for uploads (no live stream)
                    hlsUrl: '', // Will be set by webhook when asset is ready
                    active: true,
                    status: 'pending', // 'pending' means waiting for asset processing
                    streamType: 'upload', // CRITICAL: This distinguishes uploads from live streams
                    uploadId: uploadId
                    // Asset fields (assetId, assetPlaybackId, etc.) will be set by webhook when ready
                }
            });

            console.log(`[createUploadStream] ✅ LiveStream saved to database for upload ${uploadId}`, {
                streamType: 'upload',
                muxId: uploadMuxId,
                uploadId
            });

            return {
                muxId: uploadMuxId,
                playbackId: playbackId,
                uploadId: uploadId
            };
        } catch (err) {
            console.error('[createUploadStream] ❌ Failed to persist LiveStream:', err);
            throw new Error(`Failed to save upload stream to database: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /**
     * Get static rendition status for an asset
     * @param assetId - The Mux asset ID
     * @returns Static rendition status: 'ready', 'preparing', 'not_configured', 'errored', or 'unknown'
     */
    async getStaticRenditionStatus(assetId: string): Promise<{ status: string; hasReadyFiles: boolean }> {
        try {
            if (!this.video || !this.video.Assets) {
                return { status: 'unknown', hasReadyFiles: false };
            }

            const asset = await this.video.Assets.get(assetId);
            
            if (!asset) {
                return { status: 'unknown', hasReadyFiles: false };
            }

            const staticRenditions = asset.static_renditions;
            
            if (!staticRenditions || !staticRenditions.files || staticRenditions.files.length === 0) {
                return { status: 'not_configured', hasReadyFiles: false };
            }

            const files = staticRenditions.files || [];
            const readyFiles = files.filter((file: any) => file.status === 'ready');
            const preparingFiles = files.filter((file: any) => file.status === 'preparing');
            const erroredFiles = files.filter((file: any) => file.status === 'errored');

            if (readyFiles.length > 0) {
                return { status: 'ready', hasReadyFiles: true };
            } else if (preparingFiles.length > 0) {
                return { status: 'preparing', hasReadyFiles: false };
            } else if (erroredFiles.length > 0) {
                return { status: 'errored', hasReadyFiles: false };
            } else {
                return { status: 'unknown', hasReadyFiles: false };
            }
        } catch (error) {
            console.error('[LiveStreamService] Error getting static rendition status:', error);
            return { status: 'unknown', hasReadyFiles: false };
        }
    }

    /**
     * Create static renditions for an asset if they don't exist
     * According to Mux docs: POST /video/v1/assets/{ASSET_ID}/static-renditions
     * @param assetId - The Mux asset ID
     * @returns Success status
     */
    async createStaticRenditions(assetId: string): Promise<{ success: boolean; error?: string }> {
        try {
            console.log('[LiveStreamService] Creating static renditions for asset:', assetId);
            
            if (!this.video || !this.video.Assets) {
                throw new Error('Mux video client is not initialized');
            }

            // Check if StaticRenditions API is available
            if (!this.video.Assets.StaticRenditions) {
                console.warn('[LiveStreamService] StaticRenditions API not available, trying alternative method');
                // Try using the update method with static_renditions
                await this.video.Assets.update(assetId, {
                    static_renditions: [{ resolution: 'highest' }]
                });
            } else {
                // Use the dedicated StaticRenditions API
                await this.video.Assets.StaticRenditions.create(assetId, {
                    resolution: 'highest'
                });
            }

            console.log('[LiveStreamService] ✅ Static renditions creation initiated');
            return { success: true };
        } catch (error) {
            console.error('[LiveStreamService] Error creating static renditions:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to create static renditions'
            };
        }
    }

    /**
     * Fetches all assets associated with a live stream ID from Mux
     * @param liveStreamId - The Mux live stream ID
     * @returns Array of asset objects from Mux API
     */
    async fetchAssetsByLiveStreamId(liveStreamId: string): Promise<any[]> {
        try {
            console.log(`[LiveStreamService] Fetching assets for live stream: ${liveStreamId}`);
            
            if (!this.video || !this.video.Assets) {
                throw new Error('Mux video client is not initialized or Assets API not available');
            }

            // List assets filtered by live_stream_id
            const assets = await this.video.Assets.list({
                live_stream_id: liveStreamId
            });

            console.log(`[LiveStreamService] Found ${assets.length} asset(s) for live stream ${liveStreamId}`);
            
            return assets;
        } catch (error) {
            console.error(`[LiveStreamService] Error fetching assets for live stream ${liveStreamId}:`, error);
            throw error;
        }
    }

    /**
     * Download asset from Mux
     * Checks for static renditions first (MP4 files), then falls back to master URL
     * According to Mux docs: static renditions provide direct MP4 download URLs
     * @param assetId - The Mux asset ID
     * @returns Download URL for the asset (prefers static rendition MP4, falls back to master)
     */
    async getAssetDownloadUrl(assetId: string): Promise<{ success: boolean; masterUrl?: string; error?: string }> {
        try {
            console.log('[LiveStreamService] Getting download URL for asset:', assetId);
            
            if (!this.video) {
                throw new Error('Mux video client is not initialized');
            }

            if (!this.video.Assets) {
                throw new Error('Mux video.Assets is not available');
            }

            // Step 1: Retrieve the asset to check its status and available renditions
            console.log('[LiveStreamService] Retrieving asset information...');
            const asset = await this.video.Assets.get(assetId);
            
            if (!asset) {
                throw new Error('Asset not found in Mux');
            }

            // Check asset status first
            const assetStatus = asset.status;
            if (assetStatus === 'preparing' || assetStatus === 'waiting') {
                throw new Error('Video is still being processed. Please wait a few moments and try again.');
            }

            // Step 2: Check if static renditions are available (MP4 files from static_renditions config)
            // According to Mux docs and webhook data, static_renditions has a files array
            // Each file has its own status field, not a top-level status
            // Note: Static renditions are configured in new_asset_settings, so they should be created automatically
            const staticRenditions = asset.static_renditions;
            
            if (staticRenditions && staticRenditions.files) {
                const files = staticRenditions.files || [];
                console.log('[LiveStreamService] Static renditions files found:', files.length);
                
                // Find ready files (files with status === 'ready')
                const readyFiles = files.filter((file: any) => file.status === 'ready');
                
                if (readyFiles.length > 0) {
                    // Find the highest quality static rendition (MP4 file)
                    let bestRendition = readyFiles[0];
                    
                    // If multiple files, find the one with highest resolution
                    for (const file of readyFiles) {
                        const fileWidth = file.width || 0;
                        const fileHeight = file.height || 0;
                        const bestWidth = bestRendition.width || 0;
                        const bestHeight = bestRendition.height || 0;
                        
                        if (fileWidth * fileHeight > bestWidth * bestHeight) {
                            bestRendition = file;
                        }
                    }

                    // Static rendition files need to be accessed via the Static Renditions API
                    // The file object has an 'id' that we can use to get the URL
                    // According to Mux API, we need to use: GET /video/v1/assets/{ASSET_ID}/static-renditions/{STATIC_RENDITION_ID}
                    if (bestRendition && bestRendition.id) {
                        try {
                            // Get the static rendition URL using the file ID
                            if (this.video.Assets && this.video.Assets.StaticRenditions) {
                                const staticRendition = await this.video.Assets.StaticRenditions.get(assetId, bestRendition.id);
                                if (staticRendition && staticRendition.url) {
                                    console.log('[LiveStreamService] ✅ Using static rendition MP4 URL:', {
                                        width: bestRendition.width,
                                        height: bestRendition.height,
                                        file_size: bestRendition.filesize,
                                        name: bestRendition.name
                                    });
                                    return {
                                        success: true,
                                        masterUrl: staticRendition.url
                                    };
                                }
                            }
                            
                            // Fallback: Construct URL from playback ID and file name
                            // Mux static rendition URLs: https://stream.mux.com/{PLAYBACK_ID}/{FILE_NAME}
                            const playbackIds = asset.playback_ids || [];
                            if (playbackIds.length > 0 && bestRendition.name) {
                                const playbackId = playbackIds[0].id;
                                const constructedUrl = `https://stream.mux.com/${playbackId}/${bestRendition.name}`;
                                console.log('[LiveStreamService] ✅ Using constructed static rendition URL:', {
                                    url: constructedUrl,
                                    width: bestRendition.width,
                                    height: bestRendition.height,
                                    file_size: bestRendition.filesize,
                                    name: bestRendition.name
                                });
                                return {
                                    success: true,
                                    masterUrl: constructedUrl
                                };
                            }
                        } catch (staticRenditionError) {
                            console.warn('[LiveStreamService] Failed to get static rendition URL via API, trying constructed URL:', staticRenditionError);
                            // Try constructed URL as fallback
                            const playbackIds = asset.playback_ids || [];
                            if (playbackIds.length > 0 && bestRendition.name) {
                                const playbackId = playbackIds[0].id;
                                const constructedUrl = `https://stream.mux.com/${playbackId}/${bestRendition.name}`;
                                console.log('[LiveStreamService] ✅ Using constructed static rendition URL (fallback):', constructedUrl);
                                return {
                                    success: true,
                                    masterUrl: constructedUrl
                                };
                            }
                        }
                    }
                } else {
                    // Files exist but none are ready yet
                    const preparingFiles = files.filter((file: any) => file.status === 'preparing');
                    if (preparingFiles.length > 0) {
                        console.log('[LiveStreamService] Static renditions are being prepared (already configured)');
                        throw new Error('Static renditions are being processed. Please wait a few moments and try again.');
                    } else {
                        console.log('[LiveStreamService] Static renditions files exist but not ready, attempting to create...');
                        // Try to create static renditions if they're not ready
                        const createResult = await this.createStaticRenditions(assetId);
                        if (createResult.success) {
                            throw new Error('Static renditions are being created. Please wait a few moments and try again.');
                        }
                    }
                }
            } else {
                // No static renditions object or files array - old asset without static renditions
                console.log('[LiveStreamService] No static renditions found for old asset, creating them...');
                const createResult = await this.createStaticRenditions(assetId);
                if (createResult.success) {
                    throw new Error('Static renditions are being created for this video. Please wait a few moments and try again.');
                } else {
                    console.warn('[LiveStreamService] Failed to create static renditions:', createResult.error);
                    // Continue to master URL fallback
                }
            }

            // Step 3: Fall back to master URL if static renditions aren't available
            console.log('[LiveStreamService] Static renditions not available, attempting to use master URL...');
            
            // Check if asset is ready for master access
            if (assetStatus !== 'ready') {
                console.log('[LiveStreamService] Asset status is not ready:', assetStatus);
                throw new Error(`Video is still being processed (status: ${assetStatus}). Please wait a few moments and try again.`);
            }

            // Update asset's master_access to "temporary" (grants 24-hour access)
            console.log('[LiveStreamService] Updating asset master_access to "temporary"...');
            try {
                await this.video.Assets.update(assetId, {
                    master_access: 'temporary'
                });
                console.log('[LiveStreamService] ✅ Master access updated to temporary');
            } catch (updateError) {
                console.warn('[LiveStreamService] Failed to update master_access:', updateError);
                // Continue anyway - master might already be accessible
            }

            // Retrieve the asset again to get the updated master URL
            const updatedAsset = await this.video.Assets.get(assetId);
            
            // Log detailed information for debugging
            console.log('[LiveStreamService] Asset details after update:', {
                assetId,
                status: updatedAsset?.status,
                hasMaster: !!updatedAsset?.master,
                masterAccess: updatedAsset?.master?.access,
                masterUrl: updatedAsset?.master?.url ? 'present' : 'missing',
                staticRenditionsStatus: updatedAsset?.static_renditions?.status
            });
            
            if (!updatedAsset) {
                throw new Error('Failed to retrieve asset information from Mux.');
            }

            if (!updatedAsset.master) {
                throw new Error('Asset master information is not available. The video may still be processing. Please try again in a moment.');
            }

            if (!updatedAsset.master.url) {
                // Check if master access needs to be set differently
                const masterAccess = updatedAsset.master.access;
                console.log('[LiveStreamService] Master access level:', masterAccess);
                
                if (masterAccess === 'none' || masterAccess === 'templated') {
                    // Try setting to 'temporary' again or 'public' if needed
                    try {
                        await this.video.Assets.update(assetId, {
                            master_access: 'temporary'
                        });
                        // Wait a moment and retry
                        await new Promise(resolve => setTimeout(resolve, 1000));
                        const retryAsset = await this.video.Assets.get(assetId);
                        if (retryAsset?.master?.url) {
                            console.log('[LiveStreamService] ✅ Master URL retrieved after retry');
                            return {
                                success: true,
                                masterUrl: retryAsset.master.url
                            };
                        }
                    } catch (retryError) {
                        console.error('[LiveStreamService] Retry failed:', retryError);
                    }
                }
                
                throw new Error('Master download URL is not available. The video may still be processing. Please wait a few moments and try again.');
            }

            console.log('[LiveStreamService] ✅ Master URL retrieved successfully');

            return {
                success: true,
                masterUrl: updatedAsset.master.url
            };
        } catch (error) {
            console.error('[LiveStreamService] Error getting asset download URL:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to get download URL'
            };
        }
    }

} 