"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const dotenv_1 = __importDefault(require("dotenv"));
const common_1 = require("@logikchain/common");
const bridge_1 = require("./bridge");
for (const candidate of [
    path.resolve(process.cwd(), '.env.development'),
    path.resolve(process.cwd(), '../../.env.development'),
]) {
    if (fs.existsSync(candidate)) {
        dotenv_1.default.config({ path: candidate });
        break;
    }
}
dotenv_1.default.config();
const app = (0, express_1.default)();
app.use(express_1.default.json({ limit: '10mb' }));
const port = process.env.PORT || 4050;
const bridge = new bridge_1.FirebaseBridge();
// Inbound listeners can be activated via environment flag
if (process.env.ENABLE_INBOUND_LISTENERS === 'true') {
    const identityServiceUrl = process.env.IDENTITY_SERVICE_URL || 'http://identity-service:4001';
    const ordersServiceUrl = process.env.ORDERS_SERVICE_URL || 'http://orders-service:4002';
    const gigsServiceUrl = process.env.GIGS_SERVICE_URL || 'http://gigs-service:4003';
    const pamphletServiceUrl = process.env.PAMPHLET_SERVICE_URL || 'http://pamphlet-service:4004';
    const paymentsServiceUrl = process.env.PAYMENTS_SERVICE_URL || 'http://payments-service:4005';
    const payoutsServiceUrl = process.env.PAYOUTS_SERVICE_URL || 'http://payouts-service:4006';
    const cashServiceUrl = process.env.CASH_SERVICE_URL || 'http://cash-service:4007';
    const creditServiceUrl = process.env.CREDIT_SERVICE_URL || 'http://credit-service:4008';
    const financeServiceUrl = process.env.FINANCE_SERVICE_URL || 'http://finance-service:4009';
    const governanceServiceUrl = process.env.GOVERNANCE_SERVICE_URL || 'http://governance-service:4011';
    // Listen to Firestore changes (Sync Contract v2: added/modified skip self-echo; removed always propagates)
    bridge.setupInboundListener('UserProfiles', identityServiceUrl, (data) => data._sourceService !== 'identity-service');
    bridge.setupInboundListener('Orders', ordersServiceUrl, (data) => data._sourceService !== 'orders-service');
    bridge.setupInboundListener('Gigs', gigsServiceUrl, (data) => data._sourceService !== 'gigs-service');
    bridge.setupInboundListener('Routes', gigsServiceUrl, (data) => data._sourceService !== 'gigs-service');
    bridge.setupInboundListener('Pamphlets', pamphletServiceUrl, (data) => data._sourceService !== 'pamphlet-service');
    bridge.setupInboundListener('Products', pamphletServiceUrl, (data) => data._sourceService !== 'pamphlet-service');
    bridge.setupInboundListener('Payments', paymentsServiceUrl, (data) => data._sourceService !== 'payments-service');
    bridge.setupInboundListener('Payouts', payoutsServiceUrl, (data) => data._sourceService !== 'payouts-service');
    bridge.setupInboundListener('CashEntries', cashServiceUrl, (data) => data._sourceService !== 'cash-service');
    bridge.setupInboundListener('CreditLines', creditServiceUrl, (data) => data._sourceService !== 'credit-service');
    bridge.setupInboundListener('JournalEntries', financeServiceUrl, (data) => data._sourceService !== 'finance-service');
    bridge.setupInboundListener('AuditLogEntries', governanceServiceUrl, (data) => data._sourceService !== 'governance-service');
}
// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        service: 'firebase-bridge',
        timestamp: new Date().toISOString(),
        metrics: bridge.getStats(),
    });
});
// Sync metrics endpoint
app.get('/sync/status', (req, res) => {
    res.json({
        service: 'firebase-bridge',
        stats: bridge.getStats(),
        timestamp: new Date().toISOString(),
    });
});
/**
 * Triggers Sync Contract v2 Firestore -> SQLite reconciliation on a microservice
 */
app.post('/v1/bridge/reconcile', async (req, res) => {
    try {
        const targetUrl = typeof req.body?.targetUrl === 'string' ? req.body.targetUrl.trim() : '';
        if (!targetUrl) {
            return res.status(400).json({ error: 'targetUrl is required' });
        }
        const result = await bridge.triggerReconcile(targetUrl);
        return res.status(result.status).json(result.body);
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error triggering microservice reconcile');
        return res.status(502).json({ error: err.message || 'Failed to trigger reconcile' });
    }
});
/**
 * Ingests transactional outbox batches streamed from Rust or TS microservices
 */
app.post('/v1/bridge/outbox', async (req, res) => {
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
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error processing outbox batch in bridge');
        return res.status(500).json({ error: err.message || 'Internal bridge processing error' });
    }
});
/**
 * Generates signed upload URL for Cloud Storage
 */
app.post('/v1/bridge/storage/sign-upload', async (req, res) => {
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
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error generating signed upload URL');
        return res.status(500).json({ error: err.message });
    }
});
/**
 * Generates signed download URL for Cloud Storage
 */
app.post('/v1/bridge/storage/sign-download', async (req, res) => {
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
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error generating signed download URL');
        return res.status(500).json({ error: err.message });
    }
});
/**
 * Resolves or initializes a user's identity in Firebase Auth + Firestore
 */
app.post('/v1/bridge/identity/bootstrap', async (req, res) => {
    try {
        const { uid, phone, displayName, email } = req.body || {};
        if (!uid || typeof uid !== 'string') {
            return res.status(400).json({ error: 'uid is required' });
        }
        const result = await bridge.bootstrapIdentity({ uid, phone, displayName, email });
        return res.json(result);
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error bootstrapping identity in Firebase');
        return res.status(500).json({ error: err.message || 'Failed to bootstrap identity' });
    }
});
/**
 * Lists user profiles from Firestore UserProfiles
 */
app.get('/v1/bridge/identity/users', async (req, res) => {
    try {
        const role = typeof req.query.role === 'string' ? req.query.role : undefined;
        const villageId = typeof req.query.villageId === 'string' ? req.query.villageId : undefined;
        const status = typeof req.query.status === 'string' ? req.query.status : undefined;
        const users = await bridge.listIdentityUsers({ role, villageId, status });
        return res.json({ success: true, users });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error listing identity users from Firebase');
        return res.status(500).json({ error: err.message || 'Failed to list users' });
    }
});
/**
 * Fetches authoritative user profile and role from Firebase Auth + Firestore
 */
app.get('/v1/bridge/identity/users/:uid', async (req, res) => {
    try {
        const uid = String(req.params.uid);
        const user = await bridge.getIdentityUser(uid);
        if (!user) {
            return res.status(404).json({ error: 'User not found in Firebase' });
        }
        return res.json({ success: true, user });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error fetching identity user from Firebase');
        return res.status(500).json({ error: err.message || 'Failed to fetch user' });
    }
});
const ALLOWED_USER_STATUSES = new Set([
    'pending',
    'approved',
    'active',
    'suspended',
    'rejected',
    'inactive',
]);
/**
 * Updates mutable user profile fields in Firestore UserProfiles
 */
app.patch('/v1/bridge/identity/users/:uid', async (req, res) => {
    try {
        const uid = String(req.params.uid);
        const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? { ...req.body }
            : {};
        if ('status' in rawBody) {
            if (rawBody.status === undefined || rawBody.status === null) {
                delete rawBody.status;
            }
            else if (typeof rawBody.status !== 'string') {
                return res.status(400).json({
                    error: { code: 'INVALID_STATUS', message: 'status must be a string.' },
                });
            }
            else {
                const trimmedStatus = rawBody.status.trim().toLowerCase();
                if (!trimmedStatus) {
                    delete rawBody.status;
                }
                else if (!ALLOWED_USER_STATUSES.has(trimmedStatus)) {
                    return res.status(400).json({
                        error: {
                            code: 'INVALID_STATUS',
                            message: `Invalid user status '${rawBody.status}'. Allowed values: ${Array.from(ALLOWED_USER_STATUSES).join(', ')}.`,
                        },
                    });
                }
                else {
                    const isExplicitSupport = typeof rawBody.role === 'string' && rawBody.role.trim().toLowerCase() === 'support';
                    rawBody.status = trimmedStatus === 'active' && !isExplicitSupport ? 'approved' : trimmedStatus;
                }
            }
        }
        // Prevent stale/raw phone_number or phoneNumber from overriding or being used when phone is supplied.
        if ('phone' in rawBody) {
            delete rawBody.phone_number;
            delete rawBody.phoneNumber;
            if (rawBody.phone === undefined ||
                rawBody.phone === null ||
                (typeof rawBody.phone === 'string' && !rawBody.phone.trim())) {
                delete rawBody.phone;
            }
        }
        else if ('phoneNumber' in rawBody) {
            delete rawBody.phone_number;
            if (rawBody.phoneNumber === undefined ||
                rawBody.phoneNumber === null ||
                (typeof rawBody.phoneNumber === 'string' && !rawBody.phoneNumber.trim())) {
                delete rawBody.phoneNumber;
            }
        }
        const user = await bridge.updateIdentityUser(uid, rawBody);
        if (!user) {
            return res.status(404).json({ error: 'User not found in Firebase' });
        }
        return res.json({ success: true, user });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error updating identity user in Firebase');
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
app.get('/v1/bridge/firestore/:collection', async (req, res) => {
    try {
        const collection = String(req.params.collection);
        const filters = {};
        for (const [k, v] of Object.entries(req.query)) {
            if (k === 'limit' || typeof v !== 'string')
                continue;
            filters[k] = v;
        }
        const limit = typeof req.query.limit === 'string' ? Math.min(Number(req.query.limit) || 100, 500) : 100;
        const docs = await bridge.queryCollection(collection, filters, limit);
        return res.json({ success: true, items: docs });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error querying Firestore collection');
        return res.status(500).json({ error: err.message || 'Failed to query Firestore' });
    }
});
app.get('/v1/bridge/firestore/:collection/:docId', async (req, res) => {
    try {
        const doc = await bridge.getDoc(String(req.params.collection), String(req.params.docId));
        if (!doc)
            return res.status(404).json({ error: 'Document not found' });
        return res.json({ success: true, item: doc });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error reading Firestore document');
        return res.status(500).json({ error: err.message || 'Failed to read document' });
    }
});
app.post('/v1/bridge/firestore/:collection', async (req, res) => {
    try {
        const body = (req.body || {});
        const docId = typeof body.id === 'string' && body.id ? body.id : undefined;
        const doc = await bridge.upsertDoc(String(req.params.collection), docId, body);
        return res.status(201).json({ success: true, id: doc.id, item: doc });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error writing Firestore document');
        return res.status(500).json({ error: err.message || 'Failed to write document' });
    }
});
app.patch('/v1/bridge/firestore/:collection/:docId', async (req, res) => {
    try {
        const doc = await bridge.patchDoc(String(req.params.collection), String(req.params.docId), (req.body || {}));
        if (!doc)
            return res.status(404).json({ error: 'Document not found' });
        return res.json({ success: true, item: doc });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error patching Firestore document');
        return res.status(500).json({ error: err.message || 'Failed to patch document' });
    }
});
app.delete('/v1/bridge/firestore/:collection/:docId', async (req, res) => {
    try {
        const deleted = await bridge.deleteDoc(String(req.params.collection), String(req.params.docId));
        if (!deleted)
            return res.status(404).json({ error: 'Document not found' });
        return res.json({ success: true });
    }
    catch (err) {
        common_1.logger.error({ err }, 'Error deleting Firestore document');
        return res.status(500).json({ error: err.message || 'Failed to delete document' });
    }
});
app.listen(port, () => {
    common_1.logger.info({ port }, 'Firebase Sync Bridge listening for microservice outboxes');
});
exports.default = app;
