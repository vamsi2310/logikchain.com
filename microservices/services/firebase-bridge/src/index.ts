import express, { Request, Response } from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import dotenv from 'dotenv';
import { logger } from '@logikchain/common';
import { FirebaseBridge } from './bridge';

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
app.use(express.json({ limit: '10mb' }));

const port = process.env.PORT || 4050;
const bridge = new FirebaseBridge();

// Inbound listeners can be activated via environment flag
if (process.env.ENABLE_INBOUND_LISTENERS === 'true') {
  const ordersServiceUrl = process.env.ORDERS_SERVICE_URL || 'http://orders-service:4002';
  const gigsServiceUrl = process.env.GIGS_SERVICE_URL || 'http://gigs-service:4003';

  // Listen to mobile offline outbox collections
  bridge.setupInboundListener('Orders', ordersServiceUrl, (data) => data._clientSource === 'mobile_offline');
  bridge.setupInboundListener('Gigs', gigsServiceUrl, (data) => data._clientSource === 'mobile_offline');
}

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'firebase-bridge',
    timestamp: new Date().toISOString(),
    metrics: bridge.getStats(),
  });
});

// Sync metrics endpoint
app.get('/sync/status', (req: Request, res: Response) => {
  res.json({
    service: 'firebase-bridge',
    stats: bridge.getStats(),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Ingests transactional outbox batches streamed from Rust or TS microservices
 */
app.post('/v1/bridge/outbox', async (req: Request, res: Response) => {
  try {
    const { events } = req.body;
    if (!Array.isArray(events)) {
      return res.status(400).json({ error: 'Missing or invalid "events" array in request body' });
    }

    const result = await bridge.processOutboxBatch(events);
    return res.json({
      status: 'ok',
      syncedCount: result.syncedIds.length,
      failedCount: result.failedIds.length,
      syncedIds: result.syncedIds,
      failedIds: result.failedIds,
    });
  } catch (err: any) {
    logger.error({ err }, 'Error processing outbox batch in bridge');
    return res.status(500).json({ error: err.message || 'Internal bridge processing error' });
  }
});

/**
 * Generates signed upload URL for Cloud Storage
 */
app.post('/v1/bridge/storage/sign-upload', async (req: Request, res: Response) => {
  try {
    const { filePath, contentType, bucketName, expiresInMinutes } = req.body;
    if (!filePath || !contentType) {
      return res.status(400).json({ error: 'filePath and contentType are required' });
    }

    const result = await bridge.generateSignedUploadUrl({
      filePath,
      contentType,
      bucketName,
      expiresInMinutes,
    });
    return res.json(result);
  } catch (err: any) {
    logger.error({ err }, 'Error generating signed upload URL');
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Generates signed download URL for Cloud Storage
 */
app.post('/v1/bridge/storage/sign-download', async (req: Request, res: Response) => {
  try {
    const { filePath, bucketName, expiresInMinutes } = req.body;
    if (!filePath) {
      return res.status(400).json({ error: 'filePath is required' });
    }

    const result = await bridge.generateSignedDownloadUrl({
      filePath,
      bucketName,
      expiresInMinutes,
    });
    return res.json(result);
  } catch (err: any) {
    logger.error({ err }, 'Error generating signed download URL');
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Resolves or initializes a user's identity in Firebase Auth + Firestore
 */
app.post('/v1/bridge/identity/bootstrap', async (req: Request, res: Response) => {
  try {
    const { uid, phone, displayName, email } = req.body || {};
    if (!uid || typeof uid !== 'string') {
      return res.status(400).json({ error: 'uid is required' });
    }
    const result = await bridge.bootstrapIdentity({ uid, phone, displayName, email });
    return res.json(result);
  } catch (err: any) {
    logger.error({ err }, 'Error bootstrapping identity in Firebase');
    return res.status(500).json({ error: err.message || 'Failed to bootstrap identity' });
  }
});

/**
 * Lists user profiles from Firestore UserProfiles
 */
app.get('/v1/bridge/identity/users', async (req: Request, res: Response) => {
  try {
    const role = typeof req.query.role === 'string' ? req.query.role : undefined;
    const villageId = typeof req.query.villageId === 'string' ? req.query.villageId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const users = await bridge.listIdentityUsers({ role, villageId, status });
    return res.json({ success: true, users });
  } catch (err: any) {
    logger.error({ err }, 'Error listing identity users from Firebase');
    return res.status(500).json({ error: err.message || 'Failed to list users' });
  }
});

/**
 * Fetches authoritative user profile and role from Firebase Auth + Firestore
 */
app.get('/v1/bridge/identity/users/:uid', async (req: Request, res: Response) => {
  try {
    const uid = String(req.params.uid);
    const user = await bridge.getIdentityUser(uid);
    if (!user) {
      return res.status(404).json({ error: 'User not found in Firebase' });
    }
    return res.json({ success: true, user });
  } catch (err: any) {
    logger.error({ err }, 'Error fetching identity user from Firebase');
    return res.status(500).json({ error: err.message || 'Failed to fetch user' });
  }
});

/**
 * Updates mutable user profile fields in Firestore UserProfiles
 */
app.patch('/v1/bridge/identity/users/:uid', async (req: Request, res: Response) => {
  try {
    const uid = String(req.params.uid);
    const user = await bridge.updateIdentityUser(uid, req.body || {});
    if (!user) {
      return res.status(404).json({ error: 'User not found in Firebase' });
    }
    return res.json({ success: true, user });
  } catch (err: any) {
    logger.error({ err }, 'Error updating identity user in Firebase');
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    return res.status(status).json({
      error: {
        code: err?.code || 'INTERNAL',
        message: err?.message || 'Failed to update user',
      },
    });
  }
});

/**
 * Generic Firestore CRUD/query endpoints for domain microservices
 */
app.get('/v1/bridge/firestore/:collection', async (req: Request, res: Response) => {
  try {
    const collection = String(req.params.collection);
    const filters: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (k === 'limit' || typeof v !== 'string') continue;
      filters[k] = v;
    }
    const limit = typeof req.query.limit === 'string' ? Math.min(Number(req.query.limit) || 100, 500) : 100;
    const docs = await bridge.queryCollection(collection, filters, limit);
    return res.json({ success: true, items: docs });
  } catch (err: any) {
    logger.error({ err }, 'Error querying Firestore collection');
    return res.status(500).json({ error: err.message || 'Failed to query Firestore' });
  }
});

app.get('/v1/bridge/firestore/:collection/:docId', async (req: Request, res: Response) => {
  try {
    const doc = await bridge.getDoc(String(req.params.collection), String(req.params.docId));
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    return res.json({ success: true, item: doc });
  } catch (err: any) {
    logger.error({ err }, 'Error reading Firestore document');
    return res.status(500).json({ error: err.message || 'Failed to read document' });
  }
});

app.post('/v1/bridge/firestore/:collection', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const docId = typeof body.id === 'string' && body.id ? body.id : undefined;
    const doc = await bridge.upsertDoc(String(req.params.collection), docId, body);
    return res.status(201).json({ success: true, id: doc.id, item: doc });
  } catch (err: any) {
    logger.error({ err }, 'Error writing Firestore document');
    return res.status(500).json({ error: err.message || 'Failed to write document' });
  }
});

app.patch('/v1/bridge/firestore/:collection/:docId', async (req: Request, res: Response) => {
  try {
    const doc = await bridge.patchDoc(
      String(req.params.collection),
      String(req.params.docId),
      (req.body || {}) as Record<string, unknown>
    );
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    return res.json({ success: true, item: doc });
  } catch (err: any) {
    logger.error({ err }, 'Error patching Firestore document');
    return res.status(500).json({ error: err.message || 'Failed to patch document' });
  }
});

app.delete('/v1/bridge/firestore/:collection/:docId', async (req: Request, res: Response) => {
  try {
    const deleted = await bridge.deleteDoc(String(req.params.collection), String(req.params.docId));
    if (!deleted) return res.status(404).json({ error: 'Document not found' });
    return res.json({ success: true });
  } catch (err: any) {
    logger.error({ err }, 'Error deleting Firestore document');
    return res.status(500).json({ error: err.message || 'Failed to delete document' });
  }
});

app.listen(port, () => {
  logger.info({ port }, 'Firebase Sync Bridge listening for microservice outboxes');
});

export default app;

