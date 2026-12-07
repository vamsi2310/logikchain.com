import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const localDataDir = path.join(rootDir, ".local-data");
fs.mkdirSync(localDataDir, { recursive: true });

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

const forceNodeMesh = process.argv.includes("--node-mesh");
const hasCargo =
  !forceNodeMesh &&
  spawnSync("cargo", ["--version"], { stdio: "ignore", shell: true }).status === 0;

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

const commonLocalEnv = {
  NODE_ENV: "development",
  LOCAL_NO_FIREBASE: "true",
  DISABLE_FIREBASE: "true",
  ENFORCE_APP_CHECK: "false",
  LOCAL_DATA_DIR: localDataDir,
  LOCAL_OUTBOX_LOG_PATH: path.join(localDataDir, "bridge-outbox.jsonl"),
  FIREBASE_BRIDGE_URL: "http://127.0.0.1:4050",
  SYNC_INTERVAL_MS: "2500",
};

console.log("[start-local] Starting Logikchain microservices locally (NO Docker, NO Firebase)...");
console.log(`[start-local] SQLite WAL data directory: ${localDataDir}`);

// 1. Local No-Firebase Sync Bridge (:4050)
launch("firebase-bridge", "node", ["services/firebase-bridge/dist/index.js"], rootDir, {
  ...commonLocalEnv,
  PORT: "4050",
  ENABLE_INBOUND_LISTENERS: "false",
});

// 2. Domain Microservices (:4001 - :4012)
if (hasCargo) {
  console.log("[start-local] Cargo detected — launching native Rust Axum binaries...");
  const rustServices = [
    ["identity-service", 4001, "identity.db"],
    ["orders-service", 4002, "orders.db"],
    ["gigs-service", 4003, "gigs.db"],
    ["pamphlet-service", 4004, "pamphlet.db"],
    ["payments-service", 4005, "payments.db"],
    ["payouts-service", 4006, "payouts.db"],
    ["cash-service", 4007, "cash.db"],
    ["credit-service", 4008, "credit.db"],
    ["finance-service", 4009, "finance.db"],
    ["config-service", 4010, "config.db"],
    ["governance-service", 4011, "governance.db"],
    ["social-connect-service", 4012, "socialConnect.db"],
  ];
  for (const [svc, port, dbFile] of rustServices) {
    launch(svc, "cargo", ["run", "--bin", svc], path.join(rootDir, "rust-services"), {
      ...commonLocalEnv,
      PORT: String(port),
      DATABASE_PATH: path.join(localDataDir, dbFile),
    });
  }
} else {
  console.log("[start-local] Cargo not on PATH — launching Node 24 SQLite WAL local microservice mesh (:4001-:4012)...");
  launch("local-mesh", "node", ["services/local-mesh/server.mjs"], rootDir, commonLocalEnv);
}

// 3. API Gateway (:8080)
launch("gateway", "node", ["services/gateway/dist/index.js"], rootDir, {
  ...commonLocalEnv,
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
  console.log("\n[start-local] Stopping local microservices...");
  for (const child of children) {
    try {
      child.kill();
    } catch {}
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
