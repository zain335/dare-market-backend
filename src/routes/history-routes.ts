import { Router, Request, Response } from 'express';
import { prisma } from '../db/prisma-client';
import { getTradeHistory } from '../services/trade-store';
import { getCandleHistory } from '../services/candle-store';

const router = Router();

/**
 * GET /api/dares/:dareMint/trades
 * Returns paginated historical trades for a dare
 */
router.get('/:dareMint/trades', async (req: Request, res: Response) => {
  try {
    const { dareMint } = req.params;

    // Validate dare exists
    const dare = await prisma.dare.findUnique({ where: { mint: dareMint } });
    if (!dare) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Dare not found',
      });
    }

    // Parse query parameters
    const before = req.query.before ? Number(req.query.before) : undefined;
    const after = req.query.after ? Number(req.query.after) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const cursor = req.query.cursor as string | undefined;

    // Validate query parameters
    if (before !== undefined && isNaN(before)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid before parameter',
      });
    }
    if (after !== undefined && isNaN(after)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid after parameter',
      });
    }
    if (limit !== undefined && (isNaN(limit) || limit < 1 || limit > 1000)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'limit must be between 1 and 1000',
      });
    }

    // Fetch trade history
    const result = await getTradeHistory(dareMint, {
      before,
      after,
      limit,
      cursor,
    });

    return res.status(200).json(result);
  } catch (error: any) {
    console.error('Error fetching trade history:', error);

    if (error.message === 'Invalid cursor') {
      return res.status(400).json({
        error: 'Bad Request',
        message: error.message,
      });
    }

    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch trade history',
    });
  }
});

/**
 * GET /api/dares/:dareMint/candles
 * Returns paginated historical candles (OHLCV) for a dare
 */
router.get('/:dareMint/candles', async (req: Request, res: Response) => {
  try {
    const { dareMint } = req.params;

    // Validate dare exists
    const dare = await prisma.dare.findUnique({ where: { mint: dareMint } });
    if (!dare) {
      return res.status(404).json({
        error: 'Not Found',
        message: 'Dare not found',
      });
    }

    // Parse query parameters
    const resolution = req.query.resolution ? Number(req.query.resolution) : undefined;
    const end = req.query.end ? Number(req.query.end) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const cursor = req.query.cursor as string | undefined;

    // Validate query parameters
    if (resolution !== undefined && isNaN(resolution)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid resolution parameter',
      });
    }
    if (end !== undefined && isNaN(end)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid end parameter',
      });
    }
    if (limit !== undefined && (isNaN(limit) || limit < 1 || limit > 1000)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'limit must be between 1 and 1000',
      });
    }

    // Fetch candle history
    const result = await getCandleHistory(dareMint, {
      resolution,
      end,
      limit,
      cursor,
    });

    return res.status(200).json(result);
  } catch (error: any) {
    console.error('Error fetching candle history:', error);

    if (error.message === 'Invalid cursor') {
      return res.status(400).json({
        error: 'Bad Request',
        message: error.message,
      });
    }

    if (error.message?.includes('resolution must be')) {
      return res.status(400).json({
        error: 'Bad Request',
        message: error.message,
      });
    }

    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Failed to fetch candle history',
    });
  }
});

export default router;
