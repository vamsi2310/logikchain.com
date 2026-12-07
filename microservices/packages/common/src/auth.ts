import * as admin from 'firebase-admin';
import type { Request, Response, NextFunction } from 'express';
import { ClientContext, ClientPlatform, AuthenticatedUser, UserRole } from './types';

function isLocalNoFirebase(): boolean {
  return (
    process.env.LOCAL_NO_FIREBASE === 'true' ||
    process.env.DISABLE_FIREBASE === 'true'
  );
}

// Lazily initialize Firebase Admin if not already initialized
export function getFirebaseAdmin(): admin.app.App {
  if (admin.apps.length === 0) {
    const projectId =
      process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'logikchain-com';
    const storageBucket = process.env.FIREBASE_STORAGE_BUCKET || 'logikchain-com.firebasestorage.app';
    admin.initializeApp({
      projectId,
      storageBucket,
    });
  }
  return admin.app();
}

export function extractClientContext(req: Request): ClientContext {
  const rawPlatform = (req.header('X-Client-Platform') || 'web').toLowerCase();
  const platform: ClientPlatform =
    rawPlatform === 'android' ? 'android' :
    rawPlatform === 'ios' ? 'ios' :
    rawPlatform === 'web' ? 'web' : 'unknown';

  const correlationId = (req.header('X-Correlation-Id') || `corr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const idempotencyKey = req.header('Idempotency-Key') || undefined;
  const appVersion = req.header('X-Client-Version') || undefined;

  return {
    platform,
    appVersion,
    appCheckVerified: false,
    correlationId,
    idempotencyKey,
  };
}

/**
 * Middleware to verify App Check tokens across PWA (reCAPTCHA), Android (Play Integrity), and iOS (DeviceCheck/App Attest)
 */
export async function appCheckMiddleware(req: Request, res: Response, next: NextFunction): Promise<void> {
  const appCheckToken = req.header('X-Firebase-AppCheck');
  const context = (req as any).clientContext as ClientContext || extractClientContext(req);
  (req as any).clientContext = context;

  if (isLocalNoFirebase()) {
    context.appCheckVerified = true;
    return next();
  }

  // In production, enforce App Check unless explicitly bypassed in dev/test
  const enforceAppCheck = process.env.ENFORCE_APP_CHECK === 'true';

  if (!appCheckToken) {
    if (enforceAppCheck) {
      res.status(401).json({
        error: { code: 'UNAUTHENTICATED_APP', message: 'Missing App Check attestation token.' }
      });
      return;
    }
    context.appCheckVerified = false;
    return next();
  }

  try {
    const adminApp = getFirebaseAdmin();
    const appCheckClaims = await adminApp.appCheck().verifyToken(appCheckToken);
    context.appCheckVerified = true;
    context.appId = appCheckClaims.appId;
    next();
  } catch (err: any) {
    if (enforceAppCheck) {
      res.status(401).json({
        error: { code: 'INVALID_APP_CHECK', message: 'App Check verification failed.' }
      });
      return;
    }
    context.appCheckVerified = false;
    next();
  }
}

/**
 * Middleware to verify Firebase Auth ID Token (or local dev/no-Firebase tokens) and check role/status
 */
export function authMiddleware(requiredRoles?: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.header('Authorization');
    const localBypass = isLocalNoFirebase();

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (localBypass) {
        const uid = req.header('X-User-Uid') || 'usr_8977848501';
        const role = (req.header('X-User-Role') as UserRole) || 'buyer';
        if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
          res.status(403).json({
            error: {
              code: 'PERMISSION_DENIED',
              message: `User role '${role}' is not authorized for this resource.`,
            },
          });
          return;
        }
        const user: AuthenticatedUser = {
          uid,
          email: `${uid}@logikchain.local`,
          role,
          status: 'active',
          claims: { uid, role, status: 'active' },
        };
        const context = (req as any).clientContext as ClientContext || extractClientContext(req);
        context.user = user;
        (req as any).clientContext = context;
        (req as any).user = user;
        return next();
      }

      res.status(401).json({
        error: { code: 'UNAUTHENTICATED', message: 'Missing or malformed Authorization header.' }
      });
      return;
    }

    const token = authHeader.substring(7);

    // Development, Testing, and Local No-Firebase Token Bypass
    if ((process.env.NODE_ENV !== 'production' || localBypass) && (token.startsWith('dev-token') || token.startsWith('mock-jwt-token-'))) {
      let uid = 'dev-user-001';
      let role: UserRole = (req.header('X-User-Role') as UserRole) || 'buyer';

      if (token.startsWith('dev-token')) {
        const parts = token.split(':');
        uid = parts[1] || uid;
        role = (parts[2] as UserRole) || role;
      } else if (token.startsWith('mock-jwt-token-')) {
        uid = token.replace('mock-jwt-token-', '') || uid;
      }

      if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
        res.status(403).json({
          error: {
            code: 'PERMISSION_DENIED',
            message: `User role '${role}' is not authorized for this resource.`,
          },
        });
        return;
      }

      const user: AuthenticatedUser = {
        uid,
        email: `${uid}@logikchain.dev`,
        role,
        status: 'active',
        claims: { uid, role, status: 'active' },
      };
      const context = (req as any).clientContext as ClientContext || extractClientContext(req);
      context.user = user;
      (req as any).clientContext = context;
      (req as any).user = user;
      return next();
    }

    if (localBypass) {
      res.status(401).json({
        error: {
          code: 'INVALID_LOCAL_TOKEN',
          message: 'LOCAL_NO_FIREBASE mode expects dev-token:<uid>:<role> or mock-jwt-token-<uid>.',
        },
      });
      return;
    }

    try {
      const adminApp = getFirebaseAdmin();
      const decoded = await adminApp.auth().verifyIdToken(token);

      const role = (decoded.role as UserRole) || 'buyer';
      const status = (decoded.status as 'active' | 'suspended' | 'pending') || 'active';

      if (status === 'suspended') {
        res.status(403).json({
          error: { code: 'USER_SUSPENDED', message: 'Your account is suspended.' }
        });
        return;
      }

      if (requiredRoles && requiredRoles.length > 0 && !requiredRoles.includes(role)) {
        res.status(403).json({
          error: {
            code: 'PERMISSION_DENIED',
            message: `User role '${role}' is not authorized for this resource.`
          }
        });
        return;
      }

      const user: AuthenticatedUser = {
        uid: decoded.uid,
        email: decoded.email,
        phoneNumber: decoded.phone_number,
        role,
        status,
        claims: decoded,
      };

      const context = (req as any).clientContext as ClientContext || extractClientContext(req);
      context.user = user;
      (req as any).clientContext = context;
      (req as any).user = user;

      next();
    } catch (err: any) {
      res.status(401).json({
        error: { code: 'INVALID_TOKEN', message: err.message || 'Invalid or expired Firebase ID token.' }
      });
    }
  };
}
