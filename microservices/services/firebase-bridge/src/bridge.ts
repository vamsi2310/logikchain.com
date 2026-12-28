import * as admin from 'firebase-admin';
import { getFirebaseAdmin, logger } from '@logikchain/common';

export interface OutboxEventPayload {
  id: string;
  service: string;
  aggregateType?: string;
  aggregate_type?: string;
  aggregateId?: string;
  aggregate_id?: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE' | 'INSERT' | 'UPSERT';
  payload: any;
  firestoreCollection?: string;
  firestore_collection?: string;
  createdAt?: string;
  created_at?: string;
}

export interface BridgeStats {
  mode: 'firebase';
  syncContractVersion: 'v2';
  totalOutboxProcessed: number;
  totalOutboxSucceeded: number;
  totalOutboxFailed: number;
  lastSyncAt: string | null;
  storageUrlsGenerated: number;
  inboundEventsDispatched: number;
  inboundDeletesDispatched: number;
  reconcileRuns: number;
  watchedCollections: string[];
}

export class FirebaseBridge {
  private firestore: any;
  private storage: any;
  private auth: any;
  private defaultBucket: string;
  private stats: BridgeStats;

  constructor() {
    this.defaultBucket = process.env.FIREBASE_STORAGE_BUCKET || 'logikchain-com.firebasestorage.app';

    this.stats = {
      mode: 'firebase',
      syncContractVersion: 'v2',
      totalOutboxProcessed: 0,
      totalOutboxSucceeded: 0,
      totalOutboxFailed: 0,
      lastSyncAt: null,
      storageUrlsGenerated: 0,
      inboundEventsDispatched: 0,
      inboundDeletesDispatched: 0,
      reconcileRuns: 0,
      watchedCollections: [],
    };

    const adminApp = getFirebaseAdmin();
    this.firestore = adminApp.firestore();
    this.storage = adminApp.storage();
    this.auth = adminApp.auth();
  }

  /**
   * Process a batch of outbox events streamed from Rust or local microservices
   */
  public async processOutboxBatch(events: OutboxEventPayload[]): Promise<{
    syncedIds: string[];
    failedIds: string[];
  }> {
    if (!events || events.length === 0) {
      return { syncedIds: [], failedIds: [] };
    }

    const normalizedEvents = events.map((e) => ({
      ...e,
      aggregateType: e.aggregateType || e.aggregate_type || '',
      aggregateId: e.aggregateId || e.aggregate_id || '',
      firestoreCollection: e.firestoreCollection || e.firestore_collection || 'SyncJournal',
      createdAt: e.createdAt || e.created_at,
    }));

    const syncedIds: string[] = [];
    const failedIds: string[] = [];
    const batch = this.firestore.batch();

    for (const event of normalizedEvents) {
      try {
        const collection = event.firestoreCollection || 'SyncJournal';
        const docId = (event.aggregateId && String(event.aggregateId).trim()) || event.id;
        const docRef = this.firestore.collection(collection).doc(docId);

        if (event.operation === 'DELETE') {
          batch.delete(docRef);
        } else {
          const docData = {
            ...event.payload,
            _syncedAt: new Date().toISOString(),
            _lastEventId: event.id,
            _sourceService: event.service,
          };
          batch.set(docRef, docData, { merge: true });
        }
        syncedIds.push(event.id);
      } catch (err: any) {
        logger.error({ err, eventId: event.id }, 'Failed to queue event in Firestore batch');
        failedIds.push(event.id);
      }
    }

    if (syncedIds.length > 0) {
      try {
        await batch.commit();
        this.stats.totalOutboxSucceeded += syncedIds.length;
        this.stats.lastSyncAt = new Date().toISOString();
        await this.dispatchWebPushNotifications(normalizedEvents);
        await this.fanOutGigScheduleNotifications(normalizedEvents);
      } catch (commitErr: any) {
        logger.error({ commitErr }, 'Failed committing Firestore batch write');
        this.stats.totalOutboxFailed += syncedIds.length;
        return { syncedIds: [], failedIds: events.map((e) => e.id) };
      }
    }

    this.stats.totalOutboxProcessed += events.length;
    this.stats.totalOutboxFailed += failedIds.length;

    return { syncedIds, failedIds };
  }

  private async dispatchWebPushNotifications(events: OutboxEventPayload[]): Promise<void> {
    const notifEvents = events.filter(
      (e) =>
        e.operation !== 'DELETE' &&
        (e.firestoreCollection === 'Notifications' || e.firestoreCollection === 'DriverNotifications') &&
        e.payload?.recipientUid,
    );
    if (notifEvents.length === 0) return;

    const messaging = getFirebaseAdmin().messaging();
    for (const ev of notifEvents) {
      try {
        const uid = String(ev.payload.recipientUid);
        const userSnap = await this.firestore.collection('UserProfiles').doc(uid).get();
        const tokens: string[] = Array.isArray(userSnap.data()?.deviceTokens)
          ? userSnap.data().deviceTokens.filter((t: unknown): t is string => typeof t === 'string' && t.length > 0)
          : [];
        if (tokens.length === 0) continue;

        await messaging.sendEachForMulticast({
          tokens,
          notification: {
            title: String(ev.payload.title || 'Logikchain Update'),
            body: String(ev.payload.body || ''),
          },
          data: {
            category: String(ev.payload.category || ''),
            gigId: String(ev.payload.gigId || ''),
            submissionId: String(ev.payload.submissionId || ''),
          },
        });
      } catch (pushErr: any) {
        logger.warn({ pushErr, eventId: ev.id }, 'Web Push multicast dispatch failed (non-fatal)');
      }
    }
  }

  private async fanOutGigScheduleNotifications(events: OutboxEventPayload[]): Promise<void> {
    const schedEvents = events.filter(
      (e) =>
        e.operation !== 'DELETE' &&
        (e.firestoreCollection === 'GigScheduleEvents' || e.aggregateType === 'GigScheduled') &&
        Array.isArray(e.payload?.villageIds) &&
        e.payload.villageIds.length > 0,
    );
    if (schedEvents.length === 0) return;

    const messaging = getFirebaseAdmin().messaging();
    for (const ev of schedEvents) {
      try {
        const villageIds: string[] = ev.payload.villageIds.filter((v: unknown): v is string => typeof v === 'string' && v.length > 0);
        if (villageIds.length === 0) continue;
        const gigId = String(ev.payload.gigId || ev.aggregateId || '');
        const startAt = String(ev.payload.scheduledStartAt || '');
        const cutoffAt = String(ev.payload.wholesaleOrderCutoffAt || '');

        // Firestore 'in' queries support up to 30 values; chunk if needed.
        for (let i = 0; i < villageIds.length; i += 30) {
          const chunk = villageIds.slice(i, i + 30);
          const snap = await this.firestore
            .collection('UserProfiles')
            .where('status', '==', 'approved')
            .where('role', 'in', ['buyer', 'merchant'])
            .where('villageId', 'in', chunk)
            .get();

          const notifBatch = this.firestore.batch();
          const allTokens: string[] = [];
          for (const docSnap of snap.docs) {
            const data = docSnap.data() || {};
            const notifRef = this.firestore.collection('Notifications').doc();
            notifBatch.set(notifRef, {
              recipientUid: docSnap.id,
              role: data.role,
              category: 'gig_scheduled',
              gigId,
              scheduledStartAt: startAt,
              wholesaleOrderCutoffAt: cutoffAt,
              title: 'Upcoming Delivery Gig Scheduled',
              body: `Gig ${gigId} is scheduled for ${startAt}. Wholesale cutoff: ${cutoffAt}.`,
              read: false,
              createdAt: new Date().toISOString(),
            });
            if (Array.isArray(data.deviceTokens)) {
              for (const t of data.deviceTokens) {
                if (typeof t === 'string' && t.length > 0) allTokens.push(t);
              }
            }
          }
          if (!snap.empty) {
            await notifBatch.commit();
          }
          if (allTokens.length > 0) {
            await messaging.sendEachForMulticast({
              tokens: allTokens,
              notification: {
                title: 'Upcoming Delivery Gig Scheduled',
                body: `Gig ${gigId} is scheduled for ${startAt}.`,
              },
              data: { category: 'gig_scheduled', gigId },
            });
          }
        }
      } catch (err: any) {
        logger.warn({ err, eventId: ev.id }, 'GigScheduled village notification fan-out failed (non-fatal)');
      }
    }
  }

  /**
   * Generates a signed upload URL
   */
  public async generateSignedUploadUrl(options: {
    filePath: string;
    contentType: string;
    bucketName?: string;
    expiresInMinutes?: number;
  }): Promise<{ uploadUrl: string; storagePath: string; expiresAt: string }> {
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
  public async generateSignedDownloadUrl(options: {
    filePath: string;
    bucketName?: string;
    expiresInMinutes?: number;
  }): Promise<{ downloadUrl: string; expiresAt: string }> {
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
  public setupInboundListener(
    collection: string,
    targetServiceUrl: string,
    onMutateFilter?: (docData: any) => boolean
  ): () => void {
    logger.info({ collection, targetServiceUrl }, 'Initializing Firestore inbound snapshot listener (Sync Contract v2: added/modified/removed)');
    if (!this.stats.watchedCollections.includes(collection)) {
      this.stats.watchedCollections.push(collection);
    }

    const unsubscribe = this.firestore.collection(collection).onSnapshot(
      async (snapshot: any) => {
        for (const change of snapshot.docChanges()) {
          const changeType = change.type as 'added' | 'modified' | 'removed';
          if (changeType !== 'added' && changeType !== 'modified' && changeType !== 'removed') {
            continue;
          }

          const isDelete = changeType === 'removed';
          const data = isDelete ? {} : (change.doc.data() || {});
          // Never filter out deletes — removed docs have no metadata for onMutateFilter
          if (!isDelete && onMutateFilter && !onMutateFilter(data)) {
            continue;
          }

          try {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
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
                type: changeType,
                data,
                dispatchedAt: new Date().toISOString(),
              }),
            });

            if (response.ok) {
              this.stats.inboundEventsDispatched += 1;
              if (isDelete) {
                this.stats.inboundDeletesDispatched += 1;
              }
              this.stats.lastSyncAt = new Date().toISOString();
            } else {
              logger.warn(
                { status: response.status, docId: change.doc.id, changeType, collection },
                'Microservice returned non-200 for inbound sync'
              );
            }
          } catch (dispatchErr: any) {
            logger.error(
              { dispatchErr, docId: change.doc.id, changeType, collection },
              'Failed to dispatch inbound mutation to microservice'
            );
          }
        }
      },
      (error: any) => {
        logger.error({ error, collection }, 'Inbound Firestore listener encountered an error');
      }
    );

    return unsubscribe;
  }

  public getStats(): BridgeStats {
    return { ...this.stats };
  }

  private async getCloudRunIdToken(targetUrl: string): Promise<string | null> {
    if (!targetUrl.startsWith('https://')) {
      return null;
    }
    try {
      const audience = new URL(targetUrl).origin;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const resp = await fetch(
        `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`,
        { headers: { 'Metadata-Flavor': 'Google' }, signal: controller.signal }
      );
      clearTimeout(timer);
      if (!resp.ok) return null;
      const token = (await resp.text()).trim();
      return token || null;
    } catch {
      return null;
    }
  }

  /**
   * Resolves or initializes a user's identity in Firebase Auth + Firestore,
   * always preserving an existing user's role from Firebase custom claims or UserProfiles.
   */
  public async bootstrapIdentity(options: {
    uid: string;
    phone?: string;
    displayName?: string;
    email?: string;
  }): Promise<{
    success: true;
    isNewUser: boolean;
    user: Record<string, unknown>;
    claims: { role: string; status: string; officialClient: string };
  }> {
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
    const phone = options.phone || authUser.phoneNumber || (existingData.phone_number as string | undefined) || null;
    const displayName =
      (existingData.display_name as string | undefined) ||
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

    const userDoc: Record<string, unknown> = {
      ...existingData,
      user_id: uid,
      display_name: displayName,
      role,
      status,
      official_client: (existingData.official_client as string) || 'pwa',
      village_id: (existingData.village_id as string) || 'vil_ongole_01',
      locale: (existingData.locale as string) || 'en',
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
      await this.firestore.collection('UserPii').doc(uid).set(
        {
          user_id: uid,
          phone_number: phone,
          updated_at: now,
        },
        { merge: true }
      );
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
  public async getIdentityUser(uid: string): Promise<Record<string, unknown> | null> {
    let authUser: admin.auth.UserRecord | null = null;
    try {
      authUser = await this.auth.getUser(uid);
    } catch (err: any) {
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
  public async updateIdentityUser(
    uid: string,
    updates: Record<string, unknown>
  ): Promise<Record<string, unknown> | null> {
    const existing = await this.getIdentityUser(uid);
    if (!existing) {
      return null;
    }

    const allowed: Record<string, unknown> = {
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
    } else if (typeof updates.route_id === 'string') {
      allowed.route_id = updates.route_id.trim();
      allowed.routeId = updates.route_id.trim();
    }
    if (typeof updates.status === 'string' && updates.status.trim()) {
      allowed.status = updates.status.trim();
    }
    if (typeof updates.role === 'string' && updates.role.trim()) {
      const nextRole = updates.role.trim().toLowerCase();
      if (['buyer', 'merchant', 'vehicle', 'supplier'].includes(nextRole)) {
        allowed.role = nextRole;
      }
    }
    if (typeof updates.companyName === 'string' && updates.companyName.trim()) {
      allowed.companyName = updates.companyName.trim();
    }
    if (typeof updates.gstNumber === 'string') {
      allowed.gstNumber = updates.gstNumber.trim();
      allowed.gstin = updates.gstNumber.trim();
    } else if (typeof updates.gstin === 'string') {
      allowed.gstNumber = updates.gstin.trim();
      allowed.gstin = updates.gstin.trim();
    }
    if (typeof updates.email === 'string') {
      allowed.email = updates.email.trim();
    }
    if (typeof updates.vehicleCount === 'number' && Number.isFinite(updates.vehicleCount) && updates.vehicleCount >= 0) {
      allowed.vehicleCount = Math.floor(updates.vehicleCount);
    }
    if (typeof updates.regionServed === 'string') {
      allowed.regionServed = updates.regionServed.trim();
    }
    if (Array.isArray(updates.productCategories)) {
      allowed.productCategories = updates.productCategories.filter((c) => typeof c === 'string' && c.trim());
    }
    if (typeof updates.selectedPlanId === 'string') {
      allowed.selectedPlanId = updates.selectedPlanId.trim();
    }
    if (typeof updates.kycStatus === 'string' && updates.kycStatus.trim()) {
      allowed.kycStatus = updates.kycStatus.trim();
      allowed.kyc_status = updates.kycStatus.trim();
    }
    if (typeof updates.suspensionReason === 'string') allowed.suspensionReason = updates.suspensionReason;
    if (typeof updates.approvedBy === 'string') allowed.approvedBy = updates.approvedBy;
    if (typeof updates.approvedAt === 'string') allowed.approvedAt = updates.approvedAt;
    if (typeof updates.rejectionReason === 'string') allowed.rejectionReason = updates.rejectionReason;
    if (typeof updates.rejectedBy === 'string') allowed.rejectedBy = updates.rejectedBy;
    if (typeof updates.rejectedAt === 'string') allowed.rejectedAt = updates.rejectedAt;
    if (typeof updates.supplierId === 'string') {
      allowed.supplier_id = updates.supplierId.trim();
      allowed.supplierId = updates.supplierId.trim();
    } else if (typeof updates.supplier_id === 'string') {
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

    const rawPhone =
      typeof updates.phone === 'string'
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
        const err = new Error('Invalid mobile number. Use 10 digits or E.164 format (+91XXXXXXXXXX).') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'INVALID_ARGUMENT';
        throw err;
      }

      const prevPhone = String(existing.phone_number || existing.phone || '').trim();
      if (e164 !== prevPhone) {
        try {
          await this.auth.updateUser(uid, { phoneNumber: e164 });
          await this.auth.revokeRefreshTokens(uid);
        } catch (authErr: any) {
          if (authErr?.code === 'auth/phone-number-already-exists') {
            const err = new Error('This mobile number is already registered to another account.') as Error & { statusCode?: number; code?: string };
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

    if (typeof allowed.role === 'string' || typeof allowed.status === 'string') {
      try {
        const authUser = await this.auth.getUser(uid);
        const existingClaims = authUser.customClaims || {};
        const nextRole = typeof allowed.role === 'string' ? allowed.role : (existingClaims.role || existing.role || 'buyer');
        const nextStatus = typeof allowed.status === 'string' ? allowed.status : (existingClaims.status || existing.status || 'active');
        if (existingClaims.role !== nextRole || existingClaims.status !== nextStatus) {
          await this.auth.setCustomUserClaims(uid, {
            ...existingClaims,
            role: nextRole,
            status: nextStatus,
          });
        }
      } catch (claimErr) {
        logger.warn({ claimErr, uid }, 'Could not sync custom claims after updateIdentityUser');
      }
    }

    return {
      ...existing,
      ...allowed,
    };
  }

  /**
   * Lists user profiles from Firestore UserProfiles with optional filters.
   */
  public async listIdentityUsers(filters?: {
    role?: string;
    villageId?: string;
    status?: string;
  }): Promise<Record<string, unknown>[]> {
    let query: any = this.firestore.collection('UserProfiles');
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
    return snap.docs.map((doc: any) => ({
      user_id: doc.id,
      ...(doc.data() || {}),
    }));
  }

  /**
   * Generic Firestore collection query for domain microservices.
   */
  public async queryCollection(
    collectionName: string,
    filters: Record<string, string> = {},
    limitCount = 100
  ): Promise<Record<string, unknown>[]> {
    let query: any = this.firestore.collection(collectionName);
    for (const [key, val] of Object.entries(filters)) {
      if (val !== undefined && val !== '') {
        query = query.where(key, '==', val);
      }
    }
    const snap = await query.limit(limitCount).get();
    return snap.docs.map((doc: any) => ({
      id: doc.id,
      ...(doc.data() || {}),
    }));
  }

  public async getDoc(collectionName: string, docId: string): Promise<Record<string, unknown> | null> {
    const snap = await this.firestore.collection(collectionName).doc(docId).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...(snap.data() || {}) };
  }

  public async upsertDoc(
    collectionName: string,
    docId: string | undefined,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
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

  public async patchDoc(
    collectionName: string,
    docId: string,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown> | null> {
    const ref = this.firestore.collection(collectionName).doc(docId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const updates = { ...data, _updatedAt: new Date().toISOString() };
    await ref.set(updates, { merge: true });
    return { id: ref.id, ...(snap.data() || {}), ...updates };
  }

  public async triggerReconcile(targetServiceUrl: string): Promise<{ status: number; body: any }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const idToken = await this.getCloudRunIdToken(targetServiceUrl);
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    const resp = await fetch(`${targetServiceUrl.replace(/\/+$/, '')}/internal/reconcile`, {
      method: 'POST',
      headers,
    });
    const body = await resp.json().catch(() => ({}));
    if (resp.ok) {
      this.stats.reconcileRuns += 1;
      this.stats.lastSyncAt = new Date().toISOString();
    }
    return { status: resp.status, body };
  }

  public async deleteDoc(collectionName: string, docId: string): Promise<boolean> {
    const ref = this.firestore.collection(collectionName).doc(docId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }
}
