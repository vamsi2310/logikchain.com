import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");

function loadEnvFile(filePath) {
  const parsed = {};
  if (!fs.existsSync(filePath)) return parsed;
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

const dotEnvDev = loadEnvFile(path.join(rootDir, ".env.development"));
const children = [];

function launch(name, command, args, cwd, env = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...dotEnvDev, ...process.env, ...env },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  child.on("exit", (code) => {
    if (code !== null && code !== 0) {
      console.error(`[start-local] ${name} exited with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

const commonFirebaseEnv = {
  NODE_ENV: dotEnvDev.NODE_ENV || "development",
  LOCAL_NO_FIREBASE: "false",
  DISABLE_FIREBASE: "false",
  ENFORCE_APP_CHECK: dotEnvDev.ENFORCE_APP_CHECK || "false",
  FIREBASE_BRIDGE_URL: dotEnvDev.FIREBASE_BRIDGE_URL || "http://127.0.0.1:4050",
  SYNC_INTERVAL_MS: dotEnvDev.SYNC_INTERVAL_MS || "2500",
};

const projectId =
  dotEnvDev.FIREBASE_PROJECT_ID ||
  dotEnvDev.GCLOUD_PROJECT ||
  process.env.FIREBASE_PROJECT_ID ||
  "logikchain-com";

console.log(`[start-local] Starting Logikchain microservices connected to Firebase (${projectId}) — NO local database...`);

// 1. Firebase Sync Bridge (:4050) in live Firebase mode
launch("firebase-bridge", "node", ["services/firebase-bridge/dist/index.js"], rootDir, {
  ...commonFirebaseEnv,
  PORT: "4050",
  ENABLE_INBOUND_LISTENERS: "true",
});

// 2. Domain Microservices (:4001 - :4012) backed directly by Cloud Firestore
console.log("[start-local] Launching Cloud Firestore-backed microservice mesh (:4001-:4012)...");
launch("firestore-mesh", "node", ["services/local-mesh/server.mjs"], rootDir, commonFirebaseEnv);

// 3. API Gateway (:8080)
launch("gateway", "node", ["services/gateway/dist/index.js"], rootDir, {
  ...commonFirebaseEnv,
  PORT: "8080",
  IDENTITY_SERVICE_URL: "http://127.0.0.1:4001",
  ORDERS_SERVICE_URL: "http://127.0.0.1:4002",
  GIGS_SERVICE_URL: "http://127.0.0.1:4003",
  PAMPHLET_SERVICE_URL: "http://127.0.0.1:4004",
  PAYMENTS_SERVICE_URL: "http://127.0.0.1:4005",
  PAYOUTS_SERVICE_URL: "http://127.0.0.1:4006",
  CASH_SERVICE_URL: "http://127.0.0.1:4007",
  CREDIT_SERVICE_URL: "http://127.0.0.1:4008",
  FINANCE_SERVICE_URL: "http://127.0.0.1:4009",
  CONFIG_SERVICE_URL: "http://127.0.0.1:4010",
  GOVERNANCE_SERVICE_URL: "http://127.0.0.1:4011",
  SOCIAL_CONNECT_SERVICE_URL: "http://127.0.0.1:4012",
});

console.log("[start-local] Gateway: http://localhost:8080/health  |  Cluster: http://localhost:8080/health/services");

function shutdown() {
  console.log("\n[start-local] Stopping microservices...");
  for (const child of children) {
    try {
      child.kill();
    } catch {}
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
