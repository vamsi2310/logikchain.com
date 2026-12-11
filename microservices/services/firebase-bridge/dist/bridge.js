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
Object.defineProperty(exports, "__esModule", { value: true });
exports.FirebaseBridge = void 0;
const admin = __importStar(require("firebase-admin"));
const common_1 = require("@logikchain/common");
class FirebaseBridge {
    firestore;
    storage;
    auth;
    defaultBucket;
    stats;
    constructor() {
        this.defaultBucket = process.env.FIREBASE_STORAGE_BUCKET || 'logikchain-com.firebasestorage.app';
        this.stats = {
            mode: 'firebase',
            totalOutboxProcessed: 0,
            totalOutboxSucceeded: 0,
            totalOutboxFailed: 0,
            lastSyncAt: null,
            storageUrlsGenerated: 0,
            inboundEventsDispatched: 0,
        };
        const adminApp = (0, common_1.getFirebaseAdmin)();
        this.firestore = adminApp.firestore();
        this.storage = adminApp.storage();
        this.auth = adminApp.auth();
    }
    /**
     * Process a batch of outbox events streamed from Rust or local microservices
     */
    async processOutboxBatch(events) {
        if (!events || events.length === 0) {
            return { syncedIds: [], failedIds: [] };
        }
        const syncedIds = [];
        const failedIds = [];
        const batch = this.firestore.batch();
        for (const event of events) {
            try {
                const collection = event.firestoreCollection || 'SyncJournal';
                const docRef = this.firestore.collection(collection).doc(event.aggregateId);
                if (event.operation === 'DELETE') {
                    batch.delete(docRef);
                }
                else {
                    const docData = {
                        ...event.payload,
                        _syncedAt: admin.firestore.FieldValue.serverTimestamp(),
                        _lastEventId: event.id,
                        _sourceService: event.service,
                    };
                    batch.set(docRef, docData, { merge: true });
                }
                syncedIds.push(event.id);
            }
            catch (err) {
                common_1.logger.error({ err, eventId: event.id }, 'Failed to queue event in Firestore batch');
                failedIds.push(event.id);
            }
        }
        if (syncedIds.length > 0) {
            try {
                await batch.commit();
                this.stats.totalOutboxSucceeded += syncedIds.length;
                this.stats.lastSyncAt = new Date().toISOString();
            }
            catch (commitErr) {
                common_1.logger.error({ commitErr }, 'Failed committing Firestore batch write');
                this.stats.totalOutboxFailed += syncedIds.length;
                return { syncedIds: [], failedIds: events.map((e) => e.id) };
            }
        }
        this.stats.totalOutboxProcessed += events.length;
        this.stats.totalOutboxFailed += failedIds.length;
        return { syncedIds, failedIds };
    }
    /**
     * Generates a signed upload URL
     */
    async generateSignedUploadUrl(options) {
        const expiresAt = new Date(Date.now() + (options.expiresInMinutes || 15) * 60 * 1000);
        const bucket = this.storage.bucket(options.bucketName || this.defaultBucket);
        const file = bucket.file(options.filePath);
        const [uploadUrl] = await file.getSignedUrl({
            version: 'v4',
            action: 'write',
            expires: expiresAt,
            contentType: options.contentType,
        });
        this.stats.storageUrlsGenerated += 1;
        return {
            uploadUrl,
            storagePath: `gs://${bucket.name}/${options.filePath}`,
            expiresAt: expiresAt.toISOString(),
        };
    }
    /**
     * Generates a signed download URL
     */
    async generateSignedDownloadUrl(options) {
        const expiresAt = new Date(Date.now() + (options.expiresInMinutes || 60) * 60 * 1000);
        const bucket = this.storage.bucket(options.bucketName || this.defaultBucket);
        const file = bucket.file(options.filePath);
        const [downloadUrl] = await file.getSignedUrl({
            version: 'v4',
            action: 'read',
            expires: expiresAt,
        });
        this.stats.storageUrlsGenerated += 1;
        return {
            downloadUrl,
            expiresAt: expiresAt.toISOString(),
        };
    }
    /**
     * Sets up a real-time listener on Firestore
     */
    setupInboundListener(collection, targetServiceUrl, onMutateFilter) {
        common_1.logger.info({ collection, targetServiceUrl }, 'Initializing Firestore inbound snapshot listener');
        const unsubscribe = this.firestore.collection(collection).onSnapshot(async (snapshot) => {
            for (const change of snapshot.docChanges()) {
                if (change.type === 'added' || change.type === 'modified') {
                    const data = change.doc.data();
                    if (onMutateFilter && !onMutateFilter(data)) {
                        continue;
                    }
                    try {
                        const headers = { 'Content-Type': 'application/json' };
                        const idToken = await this.getCloudRunIdToken(targetServiceUrl);
                        if (idToken) {
                            headers['Authorization'] = `Bearer ${idToken}`;
                        }
                        const response = await fetch(`${targetServiceUrl}/internal/sync-inbound`, {
                            method: 'POST',
                            headers,
                            body: JSON.stringify({
                                id: change.doc.id,
                                collection,
                                type: change.type,
                                data,
                                dispatchedAt: new Date().toISOString(),
                            }),
                        });
                        if (response.ok) {
                            this.stats.inboundEventsDispatched += 1;
                        }
                        else {
                            common_1.logger.warn({ status: response.status, docId: change.doc.id }, 'Microservice returned non-200 for inbound sync');
                        }
                    }
                    catch (dispatchErr) {
                        common_1.logger.error({ dispatchErr, docId: change.doc.id }, 'Failed to dispatch inbound mutation to microservice');
                    }
                }
            }
        }, (error) => {
            common_1.logger.error({ error, collection }, 'Inbound Firestore listener encountered an error');
        });
        return unsubscribe;
    }
    getStats() {
        return { ...this.stats };
    }
    async getCloudRunIdToken(targetUrl) {
        if (!targetUrl.startsWith('https://')) {
            return null;
        }
        try {
            const audience = new URL(targetUrl).origin;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 1500);
            const resp = await fetch(`http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`, { headers: { 'Metadata-Flavor': 'Google' }, signal: controller.signal });
            clearTimeout(timer);
            if (!resp.ok)
                return null;
            const token = (await resp.text()).trim();
            return token || null;
        }
        catch {
            return null;
        }
    }
    /**
     * Resolves or initializes a user's identity in Firebase Auth + Firestore,
     * always preserving an existing user's role from Firebase custom claims or UserProfiles.
     */
    async bootstrapIdentity(options) {
        const { uid } = options;
        const authUser = await this.auth.getUser(uid);
        const profileRef = this.firestore.collection('UserProfiles').doc(uid);
        const profileSnap = await profileRef.get();
        const existingData = profileSnap.exists ? (profileSnap.data() || {}) : {};
        const claimRole = typeof authUser.customClaims?.role === 'string' ? authUser.customClaims.role : undefined;
        const profileRole = typeof existingData.role === 'string' ? existingData.role : undefined;
        const role = claimRole || profileRole || 'buyer';
        const claimStatus = typeof authUser.customClaims?.status === 'string' ? authUser.customClaims.status : undefined;
        const profileStatus = typeof existingData.status === 'string' ? existingData.status : undefined;
        const status = claimStatus || profileStatus || 'active';
        const isNewUser = !profileSnap.exists && !claimRole;
        const phone = options.phone || authUser.phoneNumber || existingData.phone_number || null;
        const displayName = existingData.display_name ||
            options.displayName ||
            authUser.displayName ||
            (phone ? `User ${phone.slice(-4)}` : 'Logikchain User');
        const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
        if (claimRole !== role || claimStatus !== status) {
            await this.auth.setCustomUserClaims(uid, {
                ...(authUser.customClaims || {}),
                role,
                status,
            });
        }
        const userDoc = {
            ...existingData,
            user_id: uid,
            display_name: displayName,
            role,
            status,
            official_client: existingData.official_client || 'pwa',
            village_id: existingData.village_id || 'vil_ongole_01',
            locale: existingData.locale || 'en',
            updated_at: now,
        };
        if (!profileSnap.exists) {
            userDoc.created_at = now;
        }
        if (options.email || authUser.email) {
            userDoc.email = options.email || authUser.email;
        }
        await profileRef.set(userDoc, { merge: true });
        if (phone) {
            await this.firestore.collection('UserPii').doc(uid).set({
                user_id: uid,
                phone_number: phone,
                updated_at: now,
            }, { merge: true });
        }
        return {
            success: true,
            isNewUser,
            user: {
                ...userDoc,
                phone_number: phone,
            },
            claims: {
                role,
                status,
                officialClient: String(userDoc.official_client),
            },
        };
    }
    /**
     * Fetches authoritative user profile and role from Firebase Auth + Firestore.
     */
    async getIdentityUser(uid) {
        let authUser = null;
        try {
            authUser = await this.auth.getUser(uid);
        }
        catch (err) {
            if (err?.code !== 'auth/user-not-found') {
                throw err;
            }
        }
        const profileSnap = await this.firestore.collection('UserProfiles').doc(uid).get();
        if (!authUser && !profileSnap.exists) {
            return null;
        }
        const data = profileSnap.exists ? (profileSnap.data() || {}) : {};
        const claimRole = typeof authUser?.customClaims?.role === 'string' ? authUser.customClaims.role : undefined;
        const profileRole = typeof data.role === 'string' ? data.role : undefined;
        const role = claimRole || profileRole || 'buyer';
        const claimStatus = typeof authUser?.customClaims?.status === 'string' ? authUser.customClaims.status : undefined;
        const profileStatus = typeof data.status === 'string' ? data.status : undefined;
        const status = claimStatus || profileStatus || 'active';
        return {
            ...data,
            user_id: uid,
            phone_number: authUser?.phoneNumber || data.phone_number || null,
            display_name: data.display_name || authUser?.displayName || 'Logikchain User',
            email: data.email || authUser?.email,
            role,
            status,
            official_client: data.official_client || 'pwa',
            village_id: data.village_id || 'vil_ongole_01',
        };
    }
    /**
     * Updates mutable profile fields in Firestore UserProfiles (never mutating role).
     */
    async updateIdentityUser(uid, updates) {
        const existing = await this.getIdentityUser(uid);
        if (!existing) {
            return null;
        }
        const allowed = {
            updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
        };
        if (typeof updates.name === 'string' && updates.name.trim()) {
            allowed.display_name = updates.name.trim();
        }
        if (typeof updates.displayName === 'string' && updates.displayName.trim()) {
            allowed.display_name = updates.displayName.trim();
        }
        if (typeof updates.villageId === 'string' && updates.villageId.trim()) {
            allowed.village_id = updates.villageId.trim();
            allowed.villageId = updates.villageId.trim();
        }
        if (typeof updates.routeId === 'string') {
            allowed.route_id = updates.routeId.trim();
            allowed.routeId = updates.routeId.trim();
        }
        else if (typeof updates.route_id === 'string') {
            allowed.route_id = updates.route_id.trim();
            allowed.routeId = updates.route_id.trim();
        }
        if (typeof updates.status === 'string' && updates.status.trim()) {
            allowed.status = updates.status.trim();
        }
        if (typeof updates.supplierId === 'string') {
            allowed.supplier_id = updates.supplierId.trim();
            allowed.supplierId = updates.supplierId.trim();
        }
        else if (typeof updates.supplier_id === 'string') {
            allowed.supplier_id = updates.supplier_id.trim();
            allowed.supplierId = updates.supplier_id.trim();
        }
        if (typeof updates.locale === 'string' && updates.locale.trim()) {
            allowed.locale = updates.locale.trim();
        }
        if (typeof updates.shopDetails === 'string') {
            allowed.shop_details = updates.shopDetails;
            allowed.shopDetails = updates.shopDetails;
        }
        if (typeof updates.vehicleNumber === 'string') {
            allowed.vehicle_number = updates.vehicleNumber;
            allowed.vehicleNumber = updates.vehicleNumber;
        }
        const rawPhone = typeof updates.phone === 'string'
            ? updates.phone.trim()
            : typeof updates.phoneNumber === 'string'
                ? updates.phoneNumber.trim()
                : typeof updates.phone_number === 'string'
                    ? updates.phone_number.trim()
                    : '';
        if (rawPhone) {
            const cleaned = rawPhone.replace(/[\s\-()]/g, '');
            const e164 = /^[0-9]{10}$/.test(cleaned) ? `+91${cleaned}` : cleaned;
            if (!/^\+[1-9][0-9]{6,14}$/.test(e164)) {
                const err = new Error('Invalid mobile number. Use 10 digits or E.164 format (+91XXXXXXXXXX).');
                err.statusCode = 400;
                err.code = 'INVALID_ARGUMENT';
                throw err;
            }
            const prevPhone = String(existing.phone_number || existing.phone || '').trim();
            if (e164 !== prevPhone) {
                try {
                    await this.auth.updateUser(uid, { phoneNumber: e164 });
                    await this.auth.revokeRefreshTokens(uid);
                }
                catch (authErr) {
                    if (authErr?.code === 'auth/phone-number-already-exists') {
                        const err = new Error('This mobile number is already registered to another account.');
                        err.statusCode = 409;
                        err.code = 'PHONE_ALREADY_EXISTS';
                        throw err;
                    }
                    if (authErr?.code !== 'auth/user-not-found') {
                        throw authErr;
                    }
                }
            }
            const tail = e164.length > 4 ? e164.slice(-4) : e164;
            allowed.phone_number = e164;
            allowed.phone = e164;
            allowed.phone_masked = `••••••${tail}`;
        }
        await this.firestore.collection('UserProfiles').doc(uid).set(allowed, { merge: true });
        return {
            ...existing,
            ...allowed,
        };
    }
    /**
     * Lists user profiles from Firestore UserProfiles with optional filters.
     */
    async listIdentityUsers(filters) {
        let query = this.firestore.collection('UserProfiles');
        if (filters?.role) {
            query = query.where('role', '==', filters.role);
        }
        if (filters?.villageId) {
            query = query.where('village_id', '==', filters.villageId);
        }
        if (filters?.status) {
            query = query.where('status', '==', filters.status);
        }
        const snap = await query.limit(100).get();
        return snap.docs.map((doc) => ({
            user_id: doc.id,
            ...(doc.data() || {}),
        }));
    }
    /**
     * Generic Firestore collection query for domain microservices.
     */
    async queryCollection(collectionName, filters = {}, limitCount = 100) {
        let query = this.firestore.collection(collectionName);
        for (const [key, val] of Object.entries(filters)) {
            if (val !== undefined && val !== '') {
                query = query.where(key, '==', val);
            }
        }
        const snap = await query.limit(limitCount).get();
        return snap.docs.map((doc) => ({
            id: doc.id,
            ...(doc.data() || {}),
        }));
    }
    async getDoc(collectionName, docId) {
        const snap = await this.firestore.collection(collectionName).doc(docId).get();
        if (!snap.exists)
            return null;
        return { id: snap.id, ...(snap.data() || {}) };
    }
    async upsertDoc(collectionName, docId, data) {
        const ref = docId
            ? this.firestore.collection(collectionName).doc(docId)
            : this.firestore.collection(collectionName).doc();
        const payload = {
            ...data,
            id: ref.id,
            _updatedAt: new Date().toISOString(),
        };
        await ref.set(payload, { merge: true });
        return payload;
    }
    async patchDoc(collectionName, docId, data) {
        const ref = this.firestore.collection(collectionName).doc(docId);
        const snap = await ref.get();
        if (!snap.exists)
            return null;
        const updates = { ...data, _updatedAt: new Date().toISOString() };
        await ref.set(updates, { merge: true });
        return { id: ref.id, ...(snap.data() || {}), ...updates };
    }
    async deleteDoc(collectionName, docId) {
        const ref = this.firestore.collection(collectionName).doc(docId);
        const snap = await ref.get();
        if (!snap.exists)
            return false;
        await ref.delete();
        return true;
    }
}
exports.FirebaseBridge = FirebaseBridge;
