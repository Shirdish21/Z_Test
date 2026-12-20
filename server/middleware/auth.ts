import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import type { NextFunction, Request, Response } from 'express';
import { loadFirebaseConfigSummary } from '../config.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: {
        uid: string;
        email: string | null;
        emailVerified: boolean;
        name: string | null;
      };
      requestId?: string;
    }
  }
}

let initialized = false;
let initAvailable = false;

/**
 * Initializes firebase-admin strictly with projectId for ID token verification.
 * Per platform rules, verifyIdToken(token) requires no IAM permissions and works
 * on both Starter Tier and user-owned Firebase projects.
 */
function ensureAdminAuth(): boolean {
  if (initialized) return initAvailable;
  initialized = true;

  const fb = loadFirebaseConfigSummary();
  if (!fb.configured || !fb.projectId) {
    initAvailable = false;
    return false;
  }

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp({ projectId: fb.projectId });
    getAuth(app);
    initAvailable = true;
  } catch {
    initAvailable = false;
  }
  return initAvailable;
}

export function isAdminAuthVerificationReady(): boolean {
  return ensureAdminAuth();
}

export async function verifyBearerToken(token: string): Promise<DecodedIdToken> {
  if (!ensureAdminAuth()) {
    throw new Error('Firebase token verification is not configured on this server.');
  }
  return getAuth(getApp()).verifyIdToken(token);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!ensureAdminAuth()) {
    res.status(503).json({
      error: {
        code: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Firebase token verification is not configured. Check firebase-applet-config.json.',
        requestId: req.requestId,
      },
    });
    return;
  }

  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Missing or invalid Authorization Bearer token.',
        requestId: req.requestId,
      },
    });
    return;
  }

  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authorization Bearer token is empty.',
        requestId: req.requestId,
      },
    });
    return;
  }

  try {
    const decoded = await verifyBearerToken(token);
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : null,
    };
    next();
  } catch {
    res.status(401).json({
      error: {
        code: 'INVALID_TOKEN',
        message: 'Authentication token could not be verified or has expired.',
        requestId: req.requestId,
      },
    });
  }
}
