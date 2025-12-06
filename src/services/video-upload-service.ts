// import Mux from '@mux/mux-node';
import { prisma } from '../db/prisma-client';
import { Connection } from '@solana/web3.js';
import { DareSubmissionService } from './dare-submission-service';

// Using require to avoid TS type issues if @types not present
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Mux = require('@mux/mux-node');

/**
 * VideoUploadService
 * Handles all video upload-related operations
 * Separated from LiveStreamService for cleaner architecture
 */
export interface VideoUploadInitResponse {
    success: boolean;
    uploadUrl: string;
    uploadId: string;
    error?: string;
}

export interface VideoUploadCompleteResponse {
    success: boolean;
    uploadId: string;
    muxId: string;
    playbackId: string;
    error?: string;
}

export class VideoUploadService {
    private video: any;
    private connection: Connection;
    private submissionService: DareSubmissionService;

    constructor(connection: Connection) {
        const tokenId = process.env.MUX_TOKEN_ID;
        const tokenSecret = process.env.MUX_TOKEN_SECRET;

        if (!tokenId || !tokenSecret) {
            throw new Error('MUX_TOKEN_ID and MUX_TOKEN_SECRET must be set in environment');
        }

        const client = new Mux({ tokenId, tokenSecret });
        this.video = client.Video;

        if (!this.video) {
            throw new Error('Failed to initialize Mux video client');
        }

        this.connection = connection;
        this.submissionService = new DareSubmissionService();
    }

    /**
     * Step 1: Initialize video upload - Creates Mux direct upload URL
     * @param corsOrigin - The origin that will be uploading the video
     * @returns Upload URL and upload ID
     */
    async initializeUpload(corsOrigin: string): Promise<VideoUploadInitResponse> {
        try {
            console.log('[VideoUploadService] Initializing upload...');
            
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

            console.log('[VideoUploadService] Upload initialized:', upload.id);

            return {
                success: true,
                uploadUrl: upload.url,
                uploadId: upload.id,
            };
        } catch (error) {
            console.error('[VideoUploadService] Error initializing upload:', error);
            return {
                success: false,
                uploadUrl: '',
                uploadId: '',
                error: error instanceof Error ? error.message : 'Failed to initialize upload'
            };
        }
    }

    /**
     * Step 2: Complete video upload - Prepares accept transaction and creates stream record
     * This returns the accept transaction that the frontend will sign and send.
     * After the frontend sends the transaction, it can call submitDareCompletion.
     * 
     * @param dareMint - The dare mint address
     * @param playerWallet - The player's wallet address
     * @param uploadId - The Mux upload ID from the upload
     * @param isMultiAccept - Whether this is a multi-accept (dare already has other players)
     * @returns Accept transaction to sign and stream info
     */
    async completeUpload(
        dareMint: string,
        playerWallet: string,
        uploadId: string
    ): Promise<VideoUploadCompleteResponse> {
        console.log('[VideoUploadService] Completing upload flow...', {
            dareMint: dareMint.slice(0, 8) + '...',
            playerWallet: playerWallet.slice(0, 8) + '...',
            uploadId
        });

        try {
            // STEP 2: Create stream record in database
            console.log('[VideoUploadService] Step 2: Creating stream record...');
            const uploadMuxId = `upload-${uploadId}`;
            const playbackId = `upload-${uploadId}`;

            // Cleanup: Check for existing stream records that might cause constraint violations
            // This handles retry scenarios where previous attempt created a stream but transaction failed
            try {
                // Delete any existing stream with this uploadId (from previous failed attempt)
                const deletedByUploadId = await prisma.liveStream.deleteMany({
                    where: { uploadId: uploadId }
                });
                if (deletedByUploadId.count > 0) {
                    console.log('[VideoUploadService] Cleaned up existing stream record by uploadId:', uploadId);
                }

                // Also check for constraint violation on [dareMint, playerWallet]
                // If there's a stream for this combination, check if it's the same upload
                const existingStream = await prisma.liveStream.findFirst({
                    where: {
                        dareMint,
                        playerWallet,
                        active: true
                    }
                });

                if (existingStream) {
                    console.log('[VideoUploadService] Found existing stream for same player, checking if we can reuse...');

                    // If it's the same uploadId, return the existing stream
                    if (existingStream.uploadId === uploadId) {
                        console.log('[VideoUploadService] Stream already exists for this upload, returning existing record');
                        return {
                            success: true,
                            uploadId,
                            muxId: existingStream.muxId,
                            playbackId: existingStream.playbackId
                        };
                    }

                    // Different uploadId but same player - delete old stream and create new one
                    console.log('[VideoUploadService] Different uploadId for same player, updating stream record...');
                    await prisma.liveStream.delete({
                        where: {
                            id: existingStream.id
                        }
                    });
                    console.log('[VideoUploadService] Deleted old stream record');
                }
            } catch (cleanupErr: any) {
                // If cleanup fails with a real conflict error, re-throw it
                if (cleanupErr.message && cleanupErr.message.includes('already taken')) {
                    throw cleanupErr;
                }
                // Otherwise log and continue - creation will handle constraint errors
                console.warn('[VideoUploadService] Cleanup warning (non-fatal):', cleanupErr.message);
            }

            let streamRecord = null;
            try {
                streamRecord = await prisma.liveStream.create({
                    data: {
                        muxId: uploadMuxId,
                        dareMint,
                        playerWallet,
                        playbackId: playbackId,
                        streamKey: uploadId,
                        wsUrl: '', // Not used for uploads
                        hlsUrl: '', // Will be set by webhook when asset is ready
                        active: true,
                        status: 'pending', // Waiting for asset processing
                        streamType: 'upload',
                        uploadId: uploadId
                    }
                });

                console.log('[VideoUploadService] ✅ Stream record created:', streamRecord.muxId);
            } catch (streamErr: any) {
                // If stream creation fails, we don't need to cleanup (nothing was created)
                console.error('[VideoUploadService] Failed to create stream record:', streamErr);
                throw new Error(`Failed to create stream record: ${streamErr.message || 'Unknown error'}`);
            }

            return {
                success: true,
                uploadId,
                muxId: uploadMuxId,
                playbackId
            };

        } catch (error) {
            console.error('[VideoUploadService] ❌ Error completing upload:', error);

            // Cleanup: Try to remove stream record if it was created
            // We can't know for sure if it was created, but we can try to delete by uploadId
            try {
                if (uploadId) {
                    const deleted = await prisma.liveStream.deleteMany({
                        where: { uploadId: uploadId }
                    });
                    if (deleted.count > 0) {
                        console.log('[VideoUploadService] Cleaned up stream record for failed upload:', uploadId);
                    }
                }
            } catch (cleanupErr) {
                console.warn('[VideoUploadService] Failed to cleanup stream record:', cleanupErr);
                // Don't fail the whole operation if cleanup fails
            }

            return {
                success: false,
                uploadId,
                muxId: '',
                playbackId: '',
                error: error instanceof Error ? error.message : 'Failed to complete upload flow'
            };
        }
    }

    /**
     * Cleanup/rollback: Removes stream record for a failed upload
     * Called when blockchain transaction fails or any error occurs
     * @param uploadId - The Mux upload ID
     * @returns Success status
     */
    async cleanupFailedUpload(uploadId: string): Promise<{ success: boolean; error?: string }> {
        try {
            console.log('[VideoUploadService] Cleaning up failed upload:', uploadId);
            
            const deleted = await prisma.liveStream.deleteMany({
                where: { uploadId: uploadId }
            });
            
            console.log('[VideoUploadService] Cleanup result:', {
                uploadId,
                deletedCount: deleted.count
            });
            
            return {
                success: true
            };
        } catch (error) {
            console.error('[VideoUploadService] Error during cleanup:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to cleanup'
            };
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
            console.log('[VideoUploadService] Creating static renditions for asset:', assetId);
            
            if (!this.video || !this.video.Assets) {
                throw new Error('Mux video client is not initialized');
            }

            // Check if StaticRenditions API is available
            if (!this.video.Assets.StaticRenditions) {
                console.warn('[VideoUploadService] StaticRenditions API not available, trying alternative method');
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

            console.log('[VideoUploadService] ✅ Static renditions creation initiated');
            return { success: true };
        } catch (error) {
            console.error('[VideoUploadService] Error creating static renditions:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to create static renditions'
            };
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
            console.log('[VideoUploadService] Getting download URL for asset:', assetId);
            
            if (!this.video) {
                throw new Error('Mux video client is not initialized');
            }

            if (!this.video.Assets) {
                throw new Error('Mux video.Assets is not available');
            }

            // Step 1: Retrieve the asset to check its status and available renditions
            console.log('[VideoUploadService] Retrieving asset information...');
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
                console.log('[VideoUploadService] Static renditions files found:', files.length);
                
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

                    // Static rendition files - check if URL is directly available or construct it
                    if (bestRendition) {
                        // First, check if URL is directly in the file object
                        if (bestRendition.url) {
                            console.log('[VideoUploadService] ✅ Using static rendition MP4 URL from file object:', {
                                width: bestRendition.width,
                                height: bestRendition.height,
                                file_size: bestRendition.filesize,
                                name: bestRendition.name
                            });
                            return {
                                success: true,
                                masterUrl: bestRendition.url
                            };
                        }
                        
                        // If no URL in file object, construct URL from playback ID and file name
                        // Mux static rendition URLs: https://stream.mux.com/{PLAYBACK_ID}/{FILE_NAME}
                        const playbackIds = asset.playback_ids || [];
                        if (playbackIds.length > 0 && bestRendition.name) {
                            const playbackId = playbackIds[0].id;
                            const constructedUrl = `https://stream.mux.com/${playbackId}/${bestRendition.name}`;
                            console.log('[VideoUploadService] ✅ Using constructed static rendition URL:', {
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
                    }
                } else {
                    // Files exist but none are ready yet
                    const preparingFiles = files.filter((file: any) => file.status === 'preparing');
                    if (preparingFiles.length > 0) {
                        console.log('[VideoUploadService] Static renditions are being prepared (already configured)');
                        throw new Error('Static renditions are being processed. Please wait a few moments and try again.');
                    } else {
                        console.log('[VideoUploadService] Static renditions files exist but not ready, attempting to create...');
                        // Try to create static renditions if they're not ready
                        const createResult = await this.createStaticRenditions(assetId);
                        if (createResult.success) {
                            throw new Error('Static renditions are being created. Please wait a few moments and try again.');
                        }
                    }
                }
            } else {
                // No static renditions object or files array - old asset without static renditions
                console.log('[VideoUploadService] No static renditions found for old asset, creating them...');
                const createResult = await this.createStaticRenditions(assetId);
                if (createResult.success) {
                    throw new Error('Static renditions are being created for this video. Please wait a few moments and try again.');
                } else {
                    console.warn('[VideoUploadService] Failed to create static renditions:', createResult.error);
                    // Continue to master URL fallback
                }
            }

            // Step 3: Fall back to master URL if static renditions aren't available
            console.log('[VideoUploadService] Static renditions not available, attempting to use master URL...');
            
            // Check if asset is ready for master access
            if (assetStatus !== 'ready') {
                console.log('[VideoUploadService] Asset status is not ready:', assetStatus);
                throw new Error(`Video is still being processed (status: ${assetStatus}). Please wait a few moments and try again.`);
            }

            // Update asset's master_access to "temporary" (grants 24-hour access)
            console.log('[VideoUploadService] Updating asset master_access to "temporary"...');
            try {
            await this.video.Assets.update(assetId, {
                master_access: 'temporary'
            });
                console.log('[VideoUploadService] ✅ Master access updated to temporary');
            } catch (updateError) {
                console.warn('[VideoUploadService] Failed to update master_access:', updateError);
                // Continue anyway - master might already be accessible
            }

            // Retrieve the asset again to get the updated master URL
            const updatedAsset = await this.video.Assets.get(assetId);
            
            // Log detailed information for debugging
            console.log('[VideoUploadService] Asset details after update:', {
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
                console.log('[VideoUploadService] Master access level:', masterAccess);
                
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
                            console.log('[VideoUploadService] ✅ Master URL retrieved after retry');
                            return {
                                success: true,
                                masterUrl: retryAsset.master.url
                            };
                        }
                    } catch (retryError) {
                        console.error('[VideoUploadService] Retry failed:', retryError);
                    }
                }
                
                throw new Error('Master download URL is not available. The video may still be processing. Please wait a few moments and try again.');
            }

            console.log('[VideoUploadService] ✅ Master URL retrieved successfully');

            return {
                success: true,
                masterUrl: updatedAsset.master.url
            };
        } catch (error) {
            console.error('[VideoUploadService] Error getting asset download URL:', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Failed to get download URL'
            };
        }
    }
}

