import express from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import dotenv from 'dotenv';
import {
  logger,
  appCheckMiddleware,
  authMiddleware,
  extractClientContext,
} from '@logikchain/common';

for (const candidate of [
  path.resolve(process.cwd(), '.env.development'),
  path.resolve(process.cwd(), '../../.env.development'),
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}
dotenv.config();

const app = express();

const DEFAULT_CORS_ORIGINS = [
  'https://logikchain-com.web.app',
  'https://logikchain-com.firebaseapp.com',
  'https://logikchain.com',
  'https://www.logikchain.com',
  'https://test.logikchain.com',
];

const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const allowedOrigins = new Set([...DEFAULT_CORS_ORIGINS, ...configuredOrigins]);

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      if (
        process.env.NODE_ENV !== 'production' &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-Idempotency-Key',
      'X-Firebase-AppCheck',
      'X-Firebase-AppId',
      'x-firebase-appid',
      'X-Client-Platform',
      'X-Client-Version',
      'X-Correlation-Id',
      'X-Geofence-Telemetry',
      'x-geofence-telemetry',
      'X-Supplier-Context',
      'X-User-Role',
      'X-User-Uid',
    ],
  })
);

// General rate limiter: 300 requests per minute per IP
const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests, please slow down.' } },
});
app.use(limiter);

// Decorate request with client platform metadata
app.use((req, res, next) => {
  const context = extractClientContext(req);
  (req as any).clientContext = context;
  res.setHeader('X-Correlation-Id', context.correlationId);
  res.setHeader('X-Served-By', 'logikchain-api-gateway');
  next();
});

// FEAT-10.04 Support-as-Supplier Proxy Middleware
function supplierProxyMiddleware(req: any, res: any, next: any) {
  const userRole = req.user?.role;
  const supplierContext = req.headers['x-supplier-context'];
  const path = req.originalUrl || req.url;

  if (userRole === 'support') {
    // Financial Exclusion Guardrail: strictly block payouts and banking mutations,
    // except explicitly authorized Support financial-review endpoints (FR-008).
    const isAllowedSupportFinancialReview =
      req.method === 'POST' &&
      (path.includes(':verify-manual') ||
        /^\/(?:api\/)?v1\/beneficiaries\/[^/]+\/verify(?:\?|$)/.test(path) ||
        /^\/(?:api\/)?v1\/payouts\/[^/]+\/review(?:\?|$)/.test(path));
    if (
      !isAllowedSupportFinancialReview &&
      (path.includes('/payouts') || path.includes('/payout-requests') || path.includes('/beneficiaries') || path.includes('/banking')) &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
    ) {
      return res.status(403).json({
        error: {
          code: 'FINANCIAL_MUTATION_PROXY_BLOCKED',
          message: 'Support proxy is strictly prohibited from executing financial or payout mutations.',
        },
      });
    }

    // Require X-Supplier-Context for supplier-scoped actions (e.g., gigs, custom routes)
    const supplierScopedPaths = ['/api/v1/gigs', '/v1/gigs'];
    const isSupplierAction = supplierScopedPaths.some((p) => path.startsWith(p)) && ['POST', 'PUT', 'PATCH'].includes(req.method);
    if (isSupplierAction && !supplierContext) {
      return res.status(422).json({
        error: {
          code: 'SUPPLIER_CONTEXT_REQUIRED',
          message: 'Support operator must specify an authorized X-Supplier-Context header.',
        },
      });
    }
  }
  next();
}

const PORT = process.env.PORT || 8080;

// Cache Cloud Run OIDC ID tokens per audience URL for service-to-service IAM auth
const oidcTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function getCloudRunIdToken(targetUrl: string): Promise<string | null> {
  if (!targetUrl.startsWith('https://')) {
    return null;
  }

  let audience: string;
  try {
    audience = new URL(targetUrl).origin;
  } catch {
    return null;
  }

  const cached = oidcTokenCache.get(audience);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.token;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    const metadataUrl =
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`;
    const resp = await fetch(metadataUrl, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return null;
    }

    const token = (await resp.text()).trim();
    if (!token) {
      return null;
    }

    let expiresAt = Date.now() + 50 * 60_000;
    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      if (typeof payload.exp === 'number') {
        expiresAt = payload.exp * 1000;
      }
    } catch {
      // keep default 50m TTL
    }

    oidcTokenCache.set(audience, { token, expiresAt });
    return token;
  } catch {
    // Not running on GCP / metadata server unavailable (e.g. local dev)
    return null;
  }
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    service: 'api-gateway',
    timestamp: new Date().toISOString(),
    supportedPlatforms: ['web', 'android', 'ios'],
  });
});

// Comprehensive microservices cluster health probe for public status dashboard
app.get('/health/services', async (req, res) => {
  const serviceConfigs = [
    { id: 'identity', epic: 'EPIC-01', name: 'Identity, Auth & Access', port: 4001, url: SERVICE_TARGETS.identity, db: 'identity_db', firestoreCollection: 'UserProfiles', firebaseTarget: 'Auth Claims & UserProfiles' },
    { id: 'orders', epic: 'EPIC-02', name: 'Orders & Commerce Fulfillment', port: 4002, url: SERVICE_TARGETS.orders, db: 'orders_db', firestoreCollection: 'Orders', firebaseTarget: 'Firestore & Storage' },
    { id: 'gigs', epic: 'EPIC-03', name: 'Gig Logistics & Fleet Dispatch', port: 4003, url: SERVICE_TARGETS.gigs, db: 'gigs_db', firestoreCollection: 'Gigs', firebaseTarget: 'Firestore & Storage' },
    { id: 'pamphlet', epic: 'EPIC-04', name: 'Pamphlet & Inventory Syndication', port: 4004, url: SERVICE_TARGETS.pamphlet, db: 'pamphlet_db', firestoreCollection: 'Pamphlets', firebaseTarget: 'Firestore & Storage' },
    { id: 'payments', epic: 'EPIC-05', name: 'Payments & UPI Collections', port: 4005, url: SERVICE_TARGETS.payments, db: 'payments_db', firestoreCollection: 'PaymentIntents', firebaseTarget: 'Firestore & Storage' },
    { id: 'payouts', epic: 'EPIC-06', name: 'Payouts & Disbursements', port: 4006, url: SERVICE_TARGETS.payouts, db: 'payouts_db', firestoreCollection: 'PayoutTransactions', firebaseTarget: 'Firestore & Storage' },
    { id: 'cash', epic: 'EPIC-07', name: 'Rural Cash & CoD Custody', port: 4007, url: SERVICE_TARGETS.cash, db: 'cash_db', firestoreCollection: 'CashSettlements', firebaseTarget: 'Firestore & Storage' },
    { id: 'credit', epic: 'EPIC-08', name: 'Merchant Working Capital Credit', port: 4008, url: SERVICE_TARGETS.credit, db: 'credit_db', firestoreCollection: 'CreditProfiles', firebaseTarget: 'Firestore & Storage' },
    { id: 'finance', epic: 'EPIC-09', name: 'Financial Ledger & Reconciliation', port: 4009, url: SERVICE_TARGETS.finance, db: 'finance_db', firestoreCollection: 'FinanceSummaries', firebaseTarget: 'Firestore & Storage' },
    { id: 'config', epic: 'EPIC-10', name: 'Platform Geo-Hierarchy & Config', port: 4010, url: SERVICE_TARGETS.config, db: 'config_db', firestoreCollection: 'Villages', firebaseTarget: 'Firestore & Storage' },
    { id: 'governance', epic: 'EPIC-11', name: 'Platform Governance & AML', port: 4011, url: SERVICE_TARGETS.governance, db: 'governance_db', firestoreCollection: 'AuditLogEntries', firebaseTarget: 'Firestore & Storage' },
    { id: 'gateway', epic: 'EPIC-12', name: 'API Gateway & Sync Engine', port: 8080, url: 'http://localhost:8080', db: 'outbox_cdc', firestoreCollection: 'Sync Engine CDC Mesh', firebaseTarget: 'Auth & App Check' },
    { id: 'socialConnect', epic: 'EPIC-13', name: 'Social Connect & Notifications', port: 4012, url: SERVICE_TARGETS.socialConnect, db: 'social_db', firestoreCollection: 'NotificationPreferences', firebaseTarget: 'FCM & Preferences' },
  ];

  const probeTimeoutMs = Number(process.env.HEALTH_PROBE_TIMEOUT_MS) || 8000;

  const results = await Promise.all(
    serviceConfigs.map(async (svc) => {
      const startTime = Date.now();
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), probeTimeoutMs);
        const endpoint = svc.id === 'gateway' ? `http://localhost:${PORT}/health` : `${svc.url}/health`;
        const headers: Record<string, string> = {};
        if (svc.id !== 'gateway') {
          const idToken = await getCloudRunIdToken(svc.url);
          if (idToken) {
            headers['Authorization'] = `Bearer ${idToken}`;
          }
        }
        const resp = await fetch(endpoint, { headers, signal: controller.signal });
        clearTimeout(timeoutId);
        const latencyMs = Date.now() - startTime;
        let data: any = {};
        try {
          data = await resp.json();
        } catch {
          // non-json response
        }

        const isOk = resp.ok && (data.status === 'ok' || data.status === 'healthy');
        const isDegraded = data.status === 'degraded' || (resp.status >= 500 && data.status);

        const dbStatus = data.database?.status || (isOk ? 'connected' : isDegraded ? 'degraded' : 'disconnected');
        const dbLatency = data.database?.latencyMs ?? (isOk ? Math.max(1, Math.round(latencyMs * 0.35)) : null);

        const fbStatus = isOk ? 'connected' : isDegraded ? 'degraded' : 'disconnected';

        const isRust = svc.id !== 'gateway';
        const runtime = data.runtime || (isRust ? 'rust-axum' : 'node-express');
        const dbEngine = data.database?.engine || (isRust ? 'sqlite' : 'firestore');
        const dbType =
          dbEngine === 'cloud-firestore'
            ? 'Cloud Firestore'
            : dbEngine === 'sqlite'
              ? 'SQLite (WAL)'
              : 'Firestore CDC Mesh';
        const dbName = data.database?.name || (dbEngine === 'sqlite' ? `${svc.id}.db` : svc.db);

        return {
          id: svc.id,
          epic: svc.epic,
          name: svc.name,
          port: svc.port,
          status: isOk ? 'healthy' : isDegraded ? 'degraded' : resp.ok ? 'healthy' : 'unreachable',
          runtime,
          httpStatus: resp.status,
          latencyMs,
          lastChecked: new Date().toISOString(),
          details: data.error || data.sync ? { sync: data.sync, error: data.error } : undefined,
          database: {
            name: dbName,
            type: dbType,
            engine: dbEngine,
            status: dbStatus,
            latencyMs: dbLatency,
            error: data.database?.error || (isDegraded ? data.error : undefined),
          },
          firebase: {
            target: svc.firebaseTarget,
            collection: svc.firestoreCollection,
            status: fbStatus,
            isListening: data.sync?.isListening ?? (isOk && svc.id !== 'gateway'),
            contractVersion: data.sync?.contractVersion || (svc.id === 'gateway' ? 'v2' : 'v1'),
            capabilities: data.sync?.capabilities || {
              inboundUpsert: false,
              inboundDelete: false,
              startupHydration: false,
              reconcileEndpoint: false,
            },
            pendingOutbox: data.sync?.pendingOutbox ?? 0,
            outboxSynced: data.sync?.totalOutboxSynced ?? 0,
            storageSynced: data.sync?.totalStorageSynced ?? 0,
            inboundSynced: data.sync?.totalInboundSynced ?? 0,
            inboundDeletes: data.sync?.totalInboundDeletes ?? 0,
            reconcileRuns: data.sync?.reconcileRuns ?? 0,
            errorsCount: data.sync?.errorsCount ?? 0,
            lastReconcileAt: data.sync?.lastReconcileAt ?? null,
            lastSyncAt: data.sync?.lastSyncAt ?? null,
          },
        };
      } catch (err: any) {
        const isRust = svc.id !== 'gateway';
        const runtime = isRust ? 'rust-axum' : 'node-express';
        const dbEngine = isRust ? 'sqlite' : 'firestore';
        const dbType = dbEngine === 'sqlite' ? 'SQLite (WAL)' : 'Firestore CDC Mesh';
        const dbName = dbEngine === 'sqlite' ? `${svc.id}.db` : svc.db;

        return {
          id: svc.id,
          epic: svc.epic,
          name: svc.name,
          port: svc.port,
          status: 'offline',
          runtime,
          httpStatus: null,
          latencyMs: Date.now() - startTime,
          lastChecked: new Date().toISOString(),
          error: err.name === 'AbortError' ? `Connection timeout (>${probeTimeoutMs}ms)` : 'Service offline or port closed',
          database: {
            name: dbName,
            type: dbType,
            engine: dbEngine,
            status: 'disconnected',
            latencyMs: null,
            error: 'Service unreachable',
          },
          firebase: {
            target: svc.firebaseTarget,
            collection: svc.firestoreCollection,
            status: 'disconnected',
            isListening: false,
            contractVersion: 'v1',
            capabilities: {
              inboundUpsert: false,
              inboundDelete: false,
              startupHydration: false,
              reconcileEndpoint: false,
            },
            pendingOutbox: 0,
            outboxSynced: 0,
            storageSynced: 0,
            inboundSynced: 0,
            inboundDeletes: 0,
            reconcileRuns: 0,
            errorsCount: 0,
            lastReconcileAt: null,
            lastSyncAt: null,
            error: 'Service unreachable',
          },
        };
      }
    })
  );

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    gateway: {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      platform: 'Logikchain Microservices Mesh',
    },
    services: results,
  });
});

// Microservice Route Map
const SERVICE_TARGETS = {
  identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:4001',
  orders: process.env.ORDERS_SERVICE_URL || 'http://localhost:4002',
  gigs: process.env.GIGS_SERVICE_URL || 'http://localhost:4003',
  pamphlet: process.env.PAMPHLET_SERVICE_URL || 'http://localhost:4004',
  payments: process.env.PAYMENTS_SERVICE_URL || 'http://localhost:4005',
  payouts: process.env.PAYOUTS_SERVICE_URL || 'http://localhost:4006',
  cash: process.env.CASH_SERVICE_URL || 'http://localhost:4007',
  credit: process.env.CREDIT_SERVICE_URL || 'http://localhost:4008',
  finance: process.env.FINANCE_SERVICE_URL || 'http://localhost:4009',
  config: process.env.CONFIG_SERVICE_URL || 'http://localhost:4010',
  governance: process.env.GOVERNANCE_SERVICE_URL || 'http://localhost:4011',
  socialConnect: process.env.SOCIAL_CONNECT_SERVICE_URL || 'http://localhost:4012',
};

// Short TTL cache for resolving supplierId/status when absent from Firebase custom claims
const userContextCache = new Map<string, { supplierId?: string; status?: string; expiresAt: number }>();

async function resolveSupplierContext(uid: string, role: string): Promise<{ supplierId?: string; status?: string }> {
  if (!uid || role !== 'supplier') return {};
  const cached = userContextCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) {
    return { supplierId: cached.supplierId, status: cached.status };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch(`${SERVICE_TARGETS.identity}/v1/users/me`, {
      headers: { 'x-user-uid': uid, 'x-user-role': role },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return {};
    const data: any = await resp.json().catch(() => ({}));
    const user = data?.user || {};
    const rawSupId = user.supplier_id || user.supplierId;
    const supplierId = typeof rawSupId === 'string' && rawSupId.trim() ? rawSupId.trim() : undefined;
    const rawStatus = user.status;
    const status = typeof rawStatus === 'string' && rawStatus.trim() ? rawStatus.trim() : undefined;
    userContextCache.set(uid, { supplierId, status, expiresAt: Date.now() + 60_000 });
    return { supplierId, status };
  } catch {
    return {};
  }
}

// Helper to construct microservice proxy (preserves full /v1/... path expected by Rust Axum services)
function proxyFor(targetUrl: string, _pathPrefix: string) {
  const proxy = createProxyMiddleware({
    target: targetUrl,
    changeOrigin: true,
    pathRewrite: (_path, req: any) => (req.originalUrl || req.url).replace(/^\/api(?=\/v1\/)/, ''),
    on: {
      proxyReq: (proxyReq, req: any) => {
        if (req.clientContext) {
          proxyReq.setHeader('x-client-platform', req.clientContext.platform);
          proxyReq.setHeader('x-correlation-id', req.clientContext.correlationId);
          if (req.clientContext.idempotencyKey) {
            proxyReq.setHeader('idempotency-key', req.clientContext.idempotencyKey);
            proxyReq.setHeader('x-idempotency-key', req.clientContext.idempotencyKey);
          } else if (req.headers['x-idempotency-key']) {
            const key = String(req.headers['x-idempotency-key']);
            proxyReq.setHeader('idempotency-key', key);
            proxyReq.setHeader('x-idempotency-key', key);
          }
          if (req.headers['x-firebase-appcheck']) {
            proxyReq.setHeader('x-firebase-appcheck', String(req.headers['x-firebase-appcheck']));
          }
          if (req.user) {
            proxyReq.setHeader('x-user-uid', req.user.uid);
            proxyReq.setHeader('x-user-role', req.user.role);
            const rawStatus = req.resolvedUserStatus || req.user.status || 'approved';
            const normalizedStatus = rawStatus === 'active' ? 'approved' : rawStatus;
            proxyReq.setHeader('x-user-status', normalizedStatus);
            const effectiveSupplierId =
              req.headers['x-supplier-context'] ||
              req.user.supplierId ||
              req.resolvedSupplierId ||
              (req.user.role === 'supplier' ? req.user.uid : '');
            if (effectiveSupplierId) {
              proxyReq.setHeader('x-supplier-id', String(effectiveSupplierId));
            }
          }
        }
        if (req.headers['x-supplier-context']) {
          proxyReq.setHeader('x-supplier-context', req.headers['x-supplier-context']);
        }
        if (req.cloudRunIdToken) {
          proxyReq.setHeader('x-serverless-authorization', `Bearer ${req.cloudRunIdToken}`);
        }
      },
      error: (err, req, res: any) => {
        logger.error({ err: err.message, targetUrl }, 'Proxy forwarding error');
        if (!res.headersSent) {
          res.status(502).json({
            error: { code: 'BAD_GATEWAY', message: 'Downstream microservice unavailable.' },
          });
        }
      },
    },
  });

  return async (req: any, res: any, next: any) => {
    if (req.user?.role === 'supplier' && !req.headers['x-supplier-context'] && !req.user.supplierId) {
      const ctx = await resolveSupplierContext(req.user.uid, req.user.role);
      if (ctx.supplierId) req.resolvedSupplierId = ctx.supplierId;
      if (ctx.status) req.resolvedUserStatus = ctx.status;
    }
    const idToken = await getCloudRunIdToken(targetUrl);
    if (idToken) {
      req.cloudRunIdToken = idToken;
    }
    return proxy(req, res, next);
  };
}

const requireApprovedSupport = (req: any, res: any, next: any) => {
  const status = req.user?.status;
  if (req.user?.role !== 'support' || (status && status !== 'approved' && status !== 'active')) {
    return res.status(403).json({
      error: { code: 'SUPPORT_ROLE_REQUIRED', message: 'Approved support role required.' },
    });
  }
  return next();
};

// Trigger manual outbox sync on a specific downstream microservice
app.post('/health/services/:id/sync', appCheckMiddleware, authMiddleware(['support']), requireApprovedSupport, async (req, res) => {
  const id = req.params.id as keyof typeof SERVICE_TARGETS;
  const target = SERVICE_TARGETS[id];
  if (!target) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: `Unknown service '${req.params.id}'` } });
  }
  try {
    const headers: Record<string, string> = {};
    const idToken = await getCloudRunIdToken(target);
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    const resp = await fetch(`${target}/sync/trigger`, { method: 'POST', headers });
    const data = await resp.json();
    return res.status(resp.status).json({ service: id, ...data });
  } catch {
    return res.status(502).json({ error: { code: 'BAD_GATEWAY', message: `Could not trigger sync on ${id}` } });
  }
});

// Trigger on-demand Sync Contract v2 Firestore -> SQLite reconcile on a microservice
app.post('/health/services/:id/reconcile', appCheckMiddleware, authMiddleware(['support']), requireApprovedSupport, async (req, res) => {
  const id = req.params.id as keyof typeof SERVICE_TARGETS;
  const target = SERVICE_TARGETS[id];
  if (!target) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: `Unknown service '${req.params.id}'` } });
  }
  try {
    const headers: Record<string, string> = {};
    const idToken = await getCloudRunIdToken(target);
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    const resp = await fetch(`${target}/internal/reconcile`, { method: 'POST', headers });
    const data = await resp.json().catch(() => ({}));
    return res.status(resp.status).json({ service: id, ...data });
  } catch {
    return res.status(502).json({ error: { code: 'BAD_GATEWAY', message: `Could not trigger reconcile on ${id}` } });
  }
});

// Public or Webhook routes (no Auth required)
app.use('/api/v1/payments/webhook', proxyFor(SERVICE_TARGETS.payments, '/api/v1/payments'));
app.use('/v1/webhooks/gateway', proxyFor(SERVICE_TARGETS.payments, '/v1'));
app.use('/v1/webhooks/payout-settlement', proxyFor(SERVICE_TARGETS.payouts, '/v1'));
app.use('/api/v1/social/webhook', proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/social'));
app.get(['/api/v1/config/catalog', '/api/v1/config/catalog/*'], proxyFor(SERVICE_TARGETS.config, '/api/v1/config'));
app.get(['/v1/config/catalog', '/v1/config/catalog/*'], proxyFor(SERVICE_TARGETS.config, '/v1/config'));
app.get(['/api/v1/config/categories', '/api/v1/config/categories/*'], proxyFor(SERVICE_TARGETS.config, '/api/v1/config'));
app.get(['/v1/config/categories', '/v1/config/categories/*'], proxyFor(SERVICE_TARGETS.config, '/v1/config'));
app.get(['/api/v1/config/units', '/api/v1/config/units/*'], proxyFor(SERVICE_TARGETS.config, '/api/v1/config'));
app.get(['/v1/config/units', '/v1/config/units/*'], proxyFor(SERVICE_TARGETS.config, '/v1/config'));
app.use('/v1/config/hierarchy', proxyFor(SERVICE_TARGETS.config, '/v1/config'));
app.get('/api/v1/config/plans', proxyFor(SERVICE_TARGETS.config, '/api/v1/config'));
app.get('/v1/config/plans', proxyFor(SERVICE_TARGETS.config, '/v1/config'));

// Pre-login OTP cooldown / lockout checks (called before Firebase Auth token exists)
app.post('/v1/auth/otp/check', appCheckMiddleware, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.post('/v1/auth/otp/attempt', appCheckMiddleware, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.post('/api/v1/auth/otp/check', appCheckMiddleware, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.post('/api/v1/auth/otp/attempt', appCheckMiddleware, proxyFor(SERVICE_TARGETS.identity, '/v1'));

// Protected Routes: Require App Check (Web/Android/iOS) + Firebase Auth + Support Proxy Check
const protectedMiddlewares = [appCheckMiddleware, authMiddleware(), supplierProxyMiddleware];

// Identity Service (:4001)
app.use('/v1/auth', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/api/v1/auth', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/api/v1'));
app.use('/api/v1/identity', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/api/v1/identity'));
app.use('/v1/users', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/buyers', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/suppliers/:supplierId/dashboard', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/suppliers/:supplierId/inventory', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/v1'));
app.use('/v1/suppliers', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/merchants', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/merchant/calendar', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/devices', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/me', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));

// Orders Service (:4002)
app.use('/api/v1/orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/api/v1/orders'));
app.use('/v1/orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/v1'));
app.use('/api/v1/delivery-submissions', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/api/v1/delivery-submissions'));
app.use('/v1/delivery-submissions', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/v1'));
app.use('/api/v1/merchant-orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/api/v1/merchant-orders'));
app.use('/v1/merchant-orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/v1'));
app.use('/v1/merchant/wholesale-orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/v1'));
app.use('/v1/merchant/retail-orders/:orderId/collect-cash', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/merchant/retail-orders', protectedMiddlewares, proxyFor(SERVICE_TARGETS.orders, '/v1'));

// Gigs Service (:4003)
app.use('/api/v1/gigs', protectedMiddlewares, proxyFor(SERVICE_TARGETS.gigs, '/api/v1/gigs'));
app.use('/v1/gigs', protectedMiddlewares, proxyFor(SERVICE_TARGETS.gigs, '/v1'));
app.use('/v1/merchant/gigs', protectedMiddlewares, proxyFor(SERVICE_TARGETS.gigs, '/v1'));
app.use('/api/v1/routes', protectedMiddlewares, proxyFor(SERVICE_TARGETS.gigs, '/api/v1'));
app.use('/v1/routes', protectedMiddlewares, proxyFor(SERVICE_TARGETS.gigs, '/v1'));

// Pamphlet & Inventory Service (:4004)
app.use('/api/v1/pamphlets', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/api/v1'));
app.use('/v1/pamphlets', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/v1'));
app.use('/api/v1/pamphlet', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/api/v1/pamphlet'));
app.use('/api/v1/products', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/api/v1'));
app.use('/v1/products', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/v1'));

// Payments Service (:4005)
app.use('/api/v1/payments', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payments, '/api/v1/payments'));
app.use('/v1/payments', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payments, '/v1'));
app.use('/api/v1/payment-intents', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payments, '/api/v1'));
app.use('/v1/payment-intents', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payments, '/v1'));

// Payouts Service (:4006)
app.use('/api/v1/payouts', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payouts, '/api/v1/payouts'));
app.use('/v1/payouts', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payouts, '/v1'));
app.use('/v1/payout-requests', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payouts, '/v1'));
app.use('/v1/beneficiaries', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payouts, '/v1'));

// Cash Custody Service (:4007)
app.use('/api/v1/cash', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/api/v1/cash'));
app.use('/v1/cash', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/cash-settlements', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/cash-discrepancies', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/handover-codes\\:resend', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/verification-code-batches', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));
app.use('/v1/verification-fallbacks', protectedMiddlewares, proxyFor(SERVICE_TARGETS.cash, '/v1'));

// Credit Service (:4008)
app.use('/api/v1/credit', protectedMiddlewares, proxyFor(SERVICE_TARGETS.credit, '/api/v1/credit'));
app.use('/v1/credit', protectedMiddlewares, proxyFor(SERVICE_TARGETS.credit, '/v1'));
app.use('/v1/credit-profiles', protectedMiddlewares, proxyFor(SERVICE_TARGETS.credit, '/v1'));
app.use('/v1/credit-increase-requests', protectedMiddlewares, proxyFor(SERVICE_TARGETS.credit, '/v1'));
app.use('/v1/credit-repayments', protectedMiddlewares, proxyFor(SERVICE_TARGETS.credit, '/v1'));

// Finance Service (:4009)
app.use('/api/v1/finance', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/api/v1/finance'));
app.use('/v1/finance', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1/finance'));
app.use('/v1/reports', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/reconciliation-runs', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/reconciliation-exceptions', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/accounting-periods', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/tax-profiles', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/tds-configurations', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/tds', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));
app.use('/v1/credit-notes', protectedMiddlewares, proxyFor(SERVICE_TARGETS.finance, '/v1'));

// Config Service (:4010)
app.use('/v1/config', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/v1'));
app.use('/api/v1/config', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/api/v1/config'));
app.use('/v1/villages', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/v1'));
app.use('/v1/entitlements', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/v1'));
app.use('/v1/subscriptions', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/v1'));
app.use('/api/v1/subscriptions', protectedMiddlewares, proxyFor(SERVICE_TARGETS.config, '/api/v1'));

// Public Aggregate Stats (001-website-home-page) — zero PII, vehicle numbers, or gig details
let publicStatsCache: { data: any; expiresAt: number } | null = null;
app.get('/v1/public/stats', async (_req: any, res: any) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (publicStatsCache && publicStatsCache.expiresAt > Date.now()) {
    return res.status(200).json(publicStatsCache.data);
  }
  try {
    const internalHeaders = { 'x-user-role': 'support', 'x-user-status': 'approved' };
    const [supRes, geoRes, ordRes, usersRes] = await Promise.allSettled([
      fetch(`${SERVICE_TARGETS.identity}/v1/suppliers`, { headers: internalHeaders }),
      fetch(`${SERVICE_TARGETS.config}/v1/config/geo`, { headers: internalHeaders }),
      fetch(`${SERVICE_TARGETS.orders}/v1/orders`, { headers: internalHeaders }),
      fetch(`${SERVICE_TARGETS.identity}/v1/users?role=merchant`, { headers: internalHeaders }),
    ]);

    let suppliersCount = 0;
    if (supRes.status === 'fulfilled' && supRes.value.ok) {
      const json: any = await supRes.value.json().catch(() => ({}));
      const list = Array.isArray(json.suppliers) ? json.suppliers : [];
      suppliersCount = list.length;
    }

    let districtsServedCount = 0;
    if (geoRes.status === 'fulfilled' && geoRes.value.ok) {
      const json: any = await geoRes.value.json().catch(() => ({}));
      const villages = Array.isArray(json.villages) ? json.villages : [];
      const districts = new Set(
        villages.map((v: any) => String(v.district || v.districtId || '').trim().toLowerCase()).filter(Boolean),
      );
      districtsServedCount = districts.size;
    }

    let merchantsCount = 0;
    if (usersRes.status === 'fulfilled' && usersRes.value.ok) {
      const json: any = await usersRes.value.json().catch(() => ({}));
      const list = Array.isArray(json.users) ? json.users : [];
      merchantsCount = list.filter((u: any) => String(u.role || '') === 'merchant').length;
    }

    let ordersServedCount = 0;
    if (ordRes.status === 'fulfilled' && ordRes.value.ok) {
      const json: any = await ordRes.value.json().catch(() => ({}));
      const list = Array.isArray(json.orders) ? json.orders : [];
      ordersServedCount = list.length;
    }

    const payload = {
      suppliersCount,
      districtsServedCount,
      merchantsCount,
      ordersServedCount,
      updatedAt: new Date().toISOString(),
    };
    publicStatsCache = { data: payload, expiresAt: Date.now() + 60_000 };
    return res.status(200).json(payload);
  } catch {
    return res.status(200).json({
      suppliersCount: 0,
      districtsServedCount: 0,
      merchantsCount: 0,
      ordersServedCount: 0,
      updatedAt: new Date().toISOString(),
    });
  }
});

// Support Portal Unified Entity Search & Financial Queue (002-support-agent-portal)
app.use('/v1/inventory', protectedMiddlewares, proxyFor(SERVICE_TARGETS.pamphlet, '/v1'));
app.use('/v1/shops', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/vehicles', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/api/v1/support/users', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/api/v1/support/users'));
app.use('/v1/support/users', protectedMiddlewares, proxyFor(SERVICE_TARGETS.identity, '/v1'));
app.use('/v1/support/financial-queue', protectedMiddlewares, proxyFor(SERVICE_TARGETS.payouts, '/v1'));
app.get('/v1/support/entities/:type', ...protectedMiddlewares, async (req: any, res: any) => {
  if (req.user?.role !== 'support' || (req.user?.status && req.user.status !== 'approved')) {
    return res.status(403).json({
      error: { code: 'SUPPORT_ROLE_REQUIRED', message: 'Support role required.' },
    });
  }
  const entityType = String(req.params.type || '').toLowerCase();
  const routeMap: Record<string, { target: string; path: string; key: string }> = {
    inventory: { target: SERVICE_TARGETS.pamphlet, path: '/v1/products', key: 'products' },
    gigs: { target: SERVICE_TARGETS.gigs, path: '/v1/gigs', key: 'gigs' },
    pamphlets: { target: SERVICE_TARGETS.pamphlet, path: '/v1/pamphlets', key: 'pamphlets' },
    routes: { target: SERVICE_TARGETS.gigs, path: '/v1/routes', key: 'routes' },
    villages: { target: SERVICE_TARGETS.config, path: '/v1/config/geo', key: 'villages' },
    shops: { target: SERVICE_TARGETS.identity, path: '/v1/shops', key: 'shops' },
    orders: { target: SERVICE_TARGETS.orders, path: '/v1/orders', key: 'orders' },
    payments: { target: SERVICE_TARGETS.payments, path: '/v1/payments', key: 'payments' },
  };
  const mapping = routeMap[entityType];
  if (!mapping) {
    return res.status(400).json({
      error: { code: 'INVALID_ENTITY_TYPE', message: `Unsupported entity type: ${entityType}` },
    });
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
  const offset = Math.max(Number(req.query.cursor || 0), 0);
  try {
    const resp = await fetch(`${mapping.target}${mapping.path}`, {
      headers: {
        'x-user-uid': req.user.uid,
        'x-user-role': req.user.role,
        'x-user-status': req.user.status || 'approved',
        'x-correlation-id': req.clientContext?.correlationId || '',
      },
    });
    const data: any = await resp.json().catch(() => ({}));
    const rawItems: any[] = Array.isArray(data[mapping.key])
      ? data[mapping.key]
      : Array.isArray(data.items)
        ? data.items
        : [];
    const filtered = q
      ? rawItems.filter((item) => JSON.stringify(item).toLowerCase().includes(q))
      : rawItems;
    const page = filtered.slice(offset, offset + limit);
    const nextCursor = offset + limit < filtered.length ? String(offset + limit) : null;
    return res.status(200).json({
      success: true,
      type: entityType,
      items: page,
      total: filtered.length,
      nextCursor,
    });
  } catch (err: any) {
    return res.status(502).json({
      error: { code: 'BAD_GATEWAY', message: err?.message || 'Downstream entity search failed.' },
    });
  }
});

// Governance Service (:4011)
app.use('/api/v1/governance', protectedMiddlewares, proxyFor(SERVICE_TARGETS.governance, '/api/v1/governance'));
app.use('/v1/governance', protectedMiddlewares, proxyFor(SERVICE_TARGETS.governance, '/v1/governance'));
app.use('/v1/ops', protectedMiddlewares, proxyFor(SERVICE_TARGETS.governance, '/v1'));

// Social Connect Service (:4012)
app.use('/api/v1/support/notifications', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/support/notifications'));
app.use('/v1/support/notifications', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/v1'));
app.use('/api/v1/social', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/social'));
app.use('/v1/social', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/v1'));
app.use('/api/v1/interaction', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/interaction'));
app.use('/api/v1/notifications', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/notifications'));
app.use('/v1/notifications', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/v1'));
app.use('/api/v1/preferences', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/api/v1/preferences'));
app.use('/v1/preferences', protectedMiddlewares, proxyFor(SERVICE_TARGETS.socialConnect, '/v1'));

// Fallback 404
app.use('*', (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route not found on API Gateway: ${req.originalUrl}` } });
});

app.listen(PORT, () => {
  logger.info(`Logikchain API Gateway running on port ${PORT} serving Web PWA, Android, and iOS`);
});
