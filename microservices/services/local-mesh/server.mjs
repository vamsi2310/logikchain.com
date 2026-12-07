import http from "node:http";
import { flushOutbox, openServiceDb, readJsonBody, sendJson, SYNC_INTERVAL_MS } from "./lib/runtime.mjs";
import { identityService } from "./domains/identity.mjs";
import { ordersService } from "./domains/orders.mjs";
import { gigsService } from "./domains/gigs.mjs";
import { pamphletService } from "./domains/pamphlet.mjs";
import { paymentsService } from "./domains/payments.mjs";
import { payoutsService } from "./domains/payouts.mjs";
import { cashService } from "./domains/cash.mjs";
import { creditService } from "./domains/credit.mjs";
import { financeService } from "./domains/finance.mjs";
import { configService } from "./domains/config.mjs";
import { governanceService } from "./domains/governance.mjs";
import { socialService } from "./domains/social.mjs";

const SERVICES = [
  identityService,
  ordersService,
  gigsService,
  pamphletService,
  paymentsService,
  payoutsService,
  cashService,
  creditService,
  financeService,
  configService,
  governanceService,
  socialService,
];

const started = [];

for (const svc of SERVICES) {
  const db = openServiceDb(svc.dbFile, svc.initSql);
  const timer = setInterval(() => {
    void flushOutbox(db);
  }, SYNC_INTERVAL_MS);

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      return sendJson(res, 204, {});
    }
    const urlObj = new URL(req.url || "/", `http://127.0.0.1:${svc.port}`);
    const urlPath = urlObj.pathname;

    if (req.method === "GET" && urlPath === "/health") {
      let dbOk = false;
      let syncedCount = 0;
      let lastSyncAt = null;
      try {
        db.prepare("SELECT 1").get();
        dbOk = true;
        const row = db
          .prepare("SELECT COUNT(*) AS cnt, MAX(synced_at) AS lastSync FROM outbox_events WHERE synced_at IS NOT NULL")
          .get();
        syncedCount = Number(row?.cnt || 0);
        lastSyncAt = row?.lastSync || null;
      } catch {
        dbOk = false;
      }
      return sendJson(res, 200, {
        status: dbOk ? "ok" : "degraded",
        service: svc.id,
        runtime: "local-sqlite-wal",
        role: svc.role,
        database: { engine: "sqlite-wal", name: svc.dbFile, status: dbOk ? "connected" : "disconnected" },
        sync: { isListening: true, totalOutboxSynced: syncedCount, lastSyncAt, errorsCount: 0 },
        timestamp: new Date().toISOString(),
      });
    }

    if (req.method === "GET" && urlPath === "/sync/status") {
      const row = db.prepare("SELECT COUNT(*) AS pending FROM outbox_events WHERE synced_at IS NULL").get();
      return sendJson(res, 200, { pendingEvents: Number(row?.pending || 0) });
    }

    if (req.method === "POST" && urlPath === "/sync/trigger") {
      const syncedOutbox = await flushOutbox(db);
      return sendJson(res, 200, { triggered: true, syncedOutbox });
    }

    if (req.method === "POST" && urlPath === "/internal/sync-inbound") {
      return sendJson(res, 200, { acknowledged: true });
    }

    const body = await readJsonBody(req);
    try {
      const result = await svc.handle(req, urlPath, body, db, urlObj.searchParams);
      if (result) {
        return sendJson(res, result[0], result[1]);
      }
      return sendJson(res, 404, {
        error: { code: "NOT_FOUND", message: `${svc.id}: route not found (${req.method} ${urlPath})` },
      });
    } catch (err) {
      console.error(`[local-mesh:${svc.id}] Error handling ${req.method} ${urlPath}:`, err);
      return sendJson(res, 500, {
        error: { code: "INTERNAL_ERROR", message: err?.message || "Unexpected service error" },
      });
    }
  });

  server.listen(svc.port, "127.0.0.1", () => {
    console.log(`[local-mesh] ${svc.id} listening on http://127.0.0.1:${svc.port} (${svc.dbFile})`);
  });
  started.push({ server, timer, db });
}

function shutdown() {
  for (const s of started) {
    clearInterval(s.timer);
    s.server.close();
    try {
      s.db.close();
    } catch {}
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
