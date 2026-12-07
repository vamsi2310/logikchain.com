import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import { getAuth, connectAuthEmulator, type Auth } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
  type Firestore,
} from "firebase/firestore";
import { getStorage, connectStorageEmulator, type FirebaseStorage } from "firebase/storage";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from "firebase/app-check";
import { env, requireFirebaseConfig } from "@/config/env";

let app: FirebaseApp | undefined;
let analytics: Analytics | undefined;
let auth: Auth | undefined;
let db: Firestore | undefined;
let storage: FirebaseStorage | undefined;
let appCheck: AppCheck | undefined;

export function getFirebaseApp(): FirebaseApp {
  if (app) return app;
  requireFirebaseConfig();
  app = getApps()[0] ?? initializeApp(env.firebase);
  return app;
}

export async function initFirebaseAnalytics(): Promise<Analytics | undefined> {
  if (analytics) return analytics;
  if (env.useEmulators || !env.firebase.measurementId) return undefined;
  try {
    if (await isSupported()) {
      analytics = getAnalytics(getFirebaseApp());
    }
  } catch {
    // Ignore when Analytics is blocked or unsupported (e.g., headless browsers)
  }
  return analytics;
}

export function getFirebaseAuth(): Auth {
  if (auth) return auth;
  auth = getAuth(getFirebaseApp());
  if (env.useEmulators) {
    connectAuthEmulator(auth, env.emulators.auth, { disableWarnings: true });
  }
  return auth;
}

export function getDb(): Firestore {
  if (db) return db;
  const settings = {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  };
  const dbId = env.firebase.databaseId;
  db =
    dbId && dbId !== "(default)"
      ? initializeFirestore(getFirebaseApp(), settings, dbId)
      : initializeFirestore(getFirebaseApp(), settings);
  if (env.useEmulators) {
    const [host, port] = env.emulators.firestore.split(":");
    connectFirestoreEmulator(db, host ?? "127.0.0.1", Number(port ?? 8080));
  }
  return db;
}

export function getBucket(): FirebaseStorage {
  if (storage) return storage;
  storage = getStorage(getFirebaseApp());
  if (env.useEmulators) {
    const [host, port] = env.emulators.storage.split(":");
    connectStorageEmulator(storage, host ?? "127.0.0.1", Number(port ?? 9199));
  }
  return storage;
}

export function getAppCheck(): AppCheck | undefined {
  if (appCheck) return appCheck;
  if (env.useEmulators || !env.recaptchaEnterpriseSiteKey) return undefined;
  appCheck = initializeAppCheck(getFirebaseApp(), {
    provider: new ReCaptchaEnterpriseProvider(env.recaptchaEnterpriseSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
  return appCheck;
}

export function initFirebase(): void {
  getFirebaseApp();
  void initFirebaseAnalytics();
  getFirebaseAuth();
  getDb();
  getBucket();
  getAppCheck();
}
