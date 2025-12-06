import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

/**
 * JWT Authentication Middleware for Admin Routes
 * Verifies Bearer token using ADMIN_API_SECRET from environment
 */
export const adminAuthMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    // Get Authorization header
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      return res.status(401).json({
        success: false,
        error: 'Authorization header missing'
      });
    }

    // Check for Bearer token format
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Invalid authorization format. Use: Bearer <token>'
      });
    }

    // Extract token
    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Token missing'
      });
    }

    // Get secret from environment
    const secret = process.env.ADMIN_API_SECRET;

    if (!secret) {
      console.error('[ADMIN-AUTH] ADMIN_API_SECRET not configured in environment');
      return res.status(500).json({
        success: false,
        error: 'Server authentication configuration error'
      });
    }

    // Verify token
    try {
      const decoded = jwt.verify(token, secret);

      // Attach decoded payload to request (optional, for future use)
      (req as any).admin = decoded;

      // Token valid, proceed to route
      next();
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        return res.status(401).json({
          success: false,
          error: 'Token expired'
        });
      } else if (err instanceof jwt.JsonWebTokenError) {
        return res.status(401).json({
          success: false,
          error: 'Invalid token'
        });
      } else {
        throw err;
      }
    }
  } catch (err) {
    console.error('[ADMIN-AUTH] Unexpected error:', err);
    return res.status(500).json({
      success: false,
      error: 'Authentication error'
    });
  }
};
