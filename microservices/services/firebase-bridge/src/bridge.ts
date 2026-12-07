import * as fs from 'node:fs';
import * as path from 'node:path';
import * as admin from 'firebase-admin';
import { getFirebaseAdmin, logger } from '@logikchain/common';

export interface OutboxEventPayload {
  id: string;
  service: string;
  aggregateType: string;
  aggregateId: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE' | 'INSERT' | 'UPSERT';
  payload: any;
  firestoreCollection: string;
  createdAt?: string;
}

export interface BridgeStats {
  mode: 'local-no-firebase' | 'firebase';
  totalOutboxProcessed: number;
  totalOutboxSucceeded: number;
  totalOutboxFailed: number;
  lastSyncAt: string | null;
  storageUrlsGenerated: number;
  inboundEventsDispatched: number;
}

export class FirebaseBridge {
  private firestore: any;
  private storage: any;
  private defaultBucket: string;
  private localMode: boolean;
  private localSinkPath: string;
  private stats: BridgeStats;

  constructor() {
    this.localMode =
      process.env.LOCAL_NO_FIREBASE === 'true' ||
      process.env.DISABLE_FIREBASE === 'true';
    this.defaultBucket = process.env.FIREBASE_STORAGE_BUCKET || 'logikchain-com.firebasestorage.app';
    this.localSinkPath =
      process.env.LOCAL_OUTBOX_LOG_PATH ||
      path.resolve(process.cwd(), '.local-data', 'bridge-outbox.jsonl');

    this.stats = {
      mode: this.localMode ? 'local-no-firebase' : 'firebase',
      totalOutboxProcessed: 0,
      totalOutboxSucceeded: 0,
      totalOutboxFailed: 0,
      lastSyncAt: null,
      storageUrlsGenerated: 0,
      inboundEventsDispatched: 0,
    };

    if (this.localMode) {
      fs.mkdirSync(path.dirname(this.localSinkPath), { recursive: true });
      logger.info({ localSinkPath: this.localSinkPath }, 'Bridge running in LOCAL_NO_FIREBASE mode (no Firestore/GCS required)');
      return;
    }

    const adminApp = getFirebaseAdmin();
    this.firestore = adminApp.firestore();
    this.storage = adminApp.storage();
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

    if (this.localMode) {
      const syncedIds: string[] = [];
      const lines = events.map((event) => {
        syncedIds.push(event.id);
        return JSON.stringify({ ...event, _syncedAt: new Date().toISOString() });
      });
      fs.appendFileSync(this.localSinkPath, `${lines.join('\n')}\n`, 'utf8');
      this.stats.totalOutboxProcessed += events.length;
      this.stats.totalOutboxSucceeded += syncedIds.length;
      this.stats.lastSyncAt = new Date().toISOString();
      return { syncedIds, failedIds: [] };
    }

    const syncedIds: string[] = [];
    const failedIds: string[] = [];
    const batch = this.firestore.batch();

    for (const event of events) {
      try {
        const collection = event.firestoreCollection || 'SyncJournal';
        const docRef = this.firestore.collection(collection).doc(event.aggregateId);

        if (event.operation === 'DELETE') {
          batch.delete(docRef);
        } else {
          const docData = {
            ...event.payload,
            _syncedAt: admin.firestore.FieldValue.serverTimestamp(),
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

  /**
   * Generates a signed upload URL (or local mock upload URL in LOCAL_NO_FIREBASE mode)
   */
  public async generateSignedUploadUrl(options: {
    filePath: string;
    contentType: string;
    bucketName?: string;
    expiresInMinutes?: number;
  }): Promise<{ uploadUrl: string; storagePath: string; expiresAt: string }> {
    const expiresAt = new Date(Date.now() + (options.expiresInMinutes || 15) * 60 * 1000);
    if (this.localMode) {
      this.stats.storageUrlsGenerated += 1;
      return {
        uploadUrl: `http://localhost:${process.env.PORT || 4050}/local-storage/${encodeURIComponent(options.filePath)}`,
        storagePath: `local://${options.filePath}`,
        expiresAt: expiresAt.toISOString(),
      };
    }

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
   * Generates a signed download URL (or local mock URL in LOCAL_NO_FIREBASE mode)
   */
  public async generateSignedDownloadUrl(options: {
    filePath: string;
    bucketName?: string;
    expiresInMinutes?: number;
  }): Promise<{ downloadUrl: string; expiresAt: string }> {
    const expiresAt = new Date(Date.now() + (options.expiresInMinutes || 60) * 60 * 1000);
    if (this.localMode) {
      this.stats.storageUrlsGenerated += 1;
      return {
        downloadUrl: `http://localhost:${process.env.PORT || 4050}/local-storage/${encodeURIComponent(options.filePath)}`,
        expiresAt: expiresAt.toISOString(),
      };
    }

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
   * Sets up a real-time listener on Firestore (skipped in LOCAL_NO_FIREBASE mode)
   */
  public setupInboundListener(
    collection: string,
    targetServiceUrl: string,
    onMutateFilter?: (docData: any) => boolean
  ): () => void {
    if (this.localMode) {
      logger.info({ collection }, 'Skipping Firestore inbound listener in LOCAL_NO_FIREBASE mode');
      return () => undefined;
    }

    logger.info({ collection, targetServiceUrl }, 'Initializing Firestore inbound snapshot listener');

    const unsubscribe = this.firestore.collection(collection).onSnapshot(
      async (snapshot: any) => {
        for (const change of snapshot.docChanges()) {
          if (change.type === 'added' || change.type === 'modified') {
            const data = change.doc.data();
            if (onMutateFilter && !onMutateFilter(data)) {
              continue;
            }

            try {
              const response = await fetch(`${targetServiceUrl}/internal/sync-inbound`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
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
              } else {
                logger.warn(
                  { status: response.status, docId: change.doc.id },
                  'Microservice returned non-200 for inbound sync'
                );
              }
            } catch (dispatchErr: any) {
              logger.error(
                { dispatchErr, docId: change.doc.id },
                'Failed to dispatch inbound mutation to microservice'
              );
            }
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
}
