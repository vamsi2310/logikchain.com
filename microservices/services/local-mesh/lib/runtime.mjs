import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const DATA_DIR = path.resolve(
  process.env.LOCAL_DATA_DIR || path.join(process.cwd(), ".local-data"),
);
export const BRIDGE_URL = process.env.FIREBASE_BRIDGE_URL || "http://127.0.0.1:4050";
export const SYNC_INTERVAL_MS = Number(process.env.SYNC_INTERVAL_MS || 2500);

fs.mkdirSync(DATA_DIR, { recursive: true });

export function ensureColumns(db, table, columns) {
  const existing = new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((r) => String(r.name)),
  );
  for (const [colName, colDef] of columns) {
    if (!existing.has(colName)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${colName} ${colDef};`);
    }
  }
}

export function openServiceDb(dbFile, initFn) {
  const fullPath = path.join(DATA_DIR, dbFile);
  const db = new DatabaseSync(fullPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS outbox_events (
      id TEXT PRIMARY KEY,
      service TEXT NOT NULL,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload TEXT NOT NULL,
      firestore_collection TEXT NOT NULL,
      created_at TEXT NOT NULL,
      synced_at TEXT
    );
  `);
  if (typeof initFn === "string") {
    db.exec(initFn);
  } else if (typeof initFn === "function") {
    initFn(db);
  }
  return db;
}

export function recordOutbox(
  db,
  service,
  aggregateType,
  aggregateId,
  operation,
  payload,
  firestoreCollection,
) {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO outbox_events (id, service, aggregate_type, aggregate_id, operation, payload, firestore_collection, created_at, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    id,
    service,
    aggregateType,
    String(aggregateId),
    operation,
    JSON.stringify(payload ?? {}),
    firestoreCollection,
    new Date().toISOString(),
  );
  return id;
}

export async function flushOutbox(db) {
  const pending = db
    .prepare(
      `SELECT id, service, aggregate_type, aggregate_id, operation, payload, firestore_collection, created_at
       FROM outbox_events WHERE synced_at IS NULL ORDER BY created_at ASC LIMIT 50`,
    )
    .all();

  if (pending.length === 0) return 0;

  const events = pending.map((r) => ({
    id: r.id,
    service: r.service,
    aggregateType: r.aggregate_type,
    aggregateId: r.aggregate_id,
    operation: r.operation,
    payload: JSON.parse(r.payload || "{}"),
    firestoreCollection: r.firestore_collection,
    createdAt: r.created_at,
  }));

  try {
    const res = await fetch(`${BRIDGE_URL}/v1/bridge/outbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events }),
    });
    if (!res.ok) return 0;
    const data = await res.json();
    const syncedIds = Array.isArray(data.syncedIds) ? data.syncedIds : [];
    const stmt = db.prepare(`UPDATE outbox_events SET synced_at = ? WHERE id = ?`);
    const now = new Date().toISOString();
    for (const id of syncedIds) stmt.run(now, id);
    return syncedIds.length;
  } catch {
    return 0;
  }
}

export async function callService(port, urlPath, { method = "GET", body, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: body !== undefined && method !== "GET" ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 502, data: { error: { code: "SERVICE_UNREACHABLE", message: err?.message || "Downstream unreachable" } } };
  } finally {
    clearTimeout(timer);
  }
}

export function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "*",
  });
  res.end(body);
}

export function apiError(status, code, message, extra = {}) {
  return [status, { error: { code, message }, ...extra }];
}

export function getActor(req, body = {}) {
  return {
    uid: String(req.headers["x-user-uid"] || body.userId || body.actorId || "usr_8977848501"),
    role: String(req.headers["x-user-role"] || body.actorRole || "buyer"),
    supplierContext: req.headers["x-supplier-context"]
      ? String(req.headers["x-supplier-context"])
      : undefined,
  };
}

export function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
