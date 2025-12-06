import { prisma } from '../db/prisma-client';

/**
 * Check if a user is eligible to attempt a dare
 * @param dareMint - Token mint address of the dare
 * @param playerWallet - Wallet address of the user attempting
 * @returns {Promise<{eligible: boolean, error?: string}>}
 */
export async function checkDareEligibility(
  dareMint: string,
  playerWallet: string
): Promise<{ eligible: boolean; error?: string }> {
  try {
    // Get dare from database
    const dare = await prisma.dare.findUnique({
      where: { mint: dareMint },
    });

    if (!dare) {
      return { eligible: false, error: 'Dare not found' };
    }

    // Get attemptability from DB (defaults to 'public' if null)
    const attemptability = dare.attemptability || 'public';

    // For public dares: No checks needed, allow immediately
    if (attemptability === 'public') {
      console.log('[Eligibility] Public dare - allowing access:', { dareMint, playerWallet });
      return { eligible: true };
    }

    // Only for private dares: Check authorization
    if (attemptability === 'private') {
      // Get authorizedAttempters array from DB
      let authorizedAttempters: string[] = [];
      if (dare.authorizedAttempters) {
        authorizedAttempters = Array.isArray(dare.authorizedAttempters)
          ? (dare.authorizedAttempters as string[])
          : [];
      }

      if (authorizedAttempters.length === 0) {
        return {
          eligible: false,
          error: 'This private dare has no authorized attempters configured',
        };
      }

      // Fetch profile using wallet address
      const profile = await prisma.profile.findUnique({
        where: { wallet: playerWallet },
      });

      if (!profile) {
        return { eligible: false, error: 'User profile not found. Please create a profile first.' };
      }

      // Check if Twitter is connected - required for private dares
      if (!profile.twitter) {
        return {
          eligible: false,
          error: 'Twitter connection is required to attempt private dares. Please connect your Twitter account.',
        };
      }

      // Check if profile.twitter is in authorizedAttempters array
      // Normalize for comparison (remove @ and lowercase)
      const normalizedTwitter = profile.twitter.replace('@', '').toLowerCase().trim();
      const normalizedAuthorized = authorizedAttempters.map((u: string) =>
        u.replace('@', '').toLowerCase().trim()
      );

      const isAuthorized = normalizedAuthorized.includes(normalizedTwitter);

      if (!isAuthorized) {
        return {
          eligible: false,
          error: 'You are not authorized to attempt this private dare',
        };
      }

      console.log('[Eligibility] Private dare - user authorized:', {
        dareMint,
        playerWallet,
        twitter: profile.twitter,
        authorizedAttempters,
      });

      return { eligible: true };
    }

    // Default: not eligible if attemptability is not 'public' or 'private'
    return { eligible: false, error: 'Invalid dare attemptability configuration' };
  } catch (error) {
    console.error('[Eligibility] Error checking eligibility:', error);
    return {
      eligible: false,
      error: 'Failed to check eligibility: ' + (error instanceof Error ? error.message : 'Unknown error'),
    };
  }
}

