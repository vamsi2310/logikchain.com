import { useCallback, useEffect, useState } from "react";
import { ArrowClockwise, Database, CheckCircle, WarningCircle, Cpu } from "@phosphor-icons/react";
import { PublicLayout } from "@/ui/Layout";
import { Badge, Button, Card, CardSkeleton, ErrorBanner, StatTile } from "@/ui/primitives";
import {
  RUST_SERVICES_CATALOG,
  rustApi,
  type MicroserviceHealth,
} from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";

export function StatusAndMicroservicesPage({ mode = "status" }: { mode?: "status" | "microservices" }) {
  const [loading, setLoading] = useState(true);
  const [gatewayUp, setGatewayUp] = useState(false);
  const [probeError, setProbeError] = useState<FormattedError | null>(null);
  const [services, setServices] = useState<MicroserviceHealth[]>([]);
  const [lastChecked, setLastChecked] = useState<string>("");
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string>("");

  const probe = useCallback(async () => {
    setLoading(true);
    setProbeError(null);
    try {
      const res = await rustApi.healthServices();
      setGatewayUp(true);
      setServices(res.services || []);
      setLastChecked(res.gateway?.timestamp || new Date().toISOString());
    } catch (err) {
      setGatewayUp(false);
      setServices([]);
      setProbeError(formatAppError(err, "API Gateway health probe"));
      setLastChecked(new Date().toISOString());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void probe();
  }, [probe]);

  const rustServices = services.filter((s) => s.id !== "gateway" && s.runtime !== "node-express");
  const rustServicesCount =
    gatewayUp && services.length > 0 ? rustServices.length : RUST_SERVICES_CATALOG.length;
  const gatewayCount = gatewayUp && services.length > 0 ? services.length - rustServices.length : 0;
  const totalServicesCount = gatewayUp && services.length > 0 ? services.length : RUST_SERVICES_CATALOG.length;
  const healthyCount = services.filter((s) => s.status === "healthy").length;
  const v2Count = services.filter((s) => s.firebase.contractVersion === "v2").length;

  async function handleTriggerSync(id: string) {
    setSyncingId(id);
    setActionMessage("");
    try {
      const res = await rustApi.triggerServiceSync(id);
      const count = res.syncedCount ?? res.syncedOutbox ?? 0;
      setActionMessage(
        count > 0
          ? `Flushed ${count} pending outbox event(s) from ${id} to Firestore.`
          : `${id} outbox is already up to date (0 pending events flushed).`,
      );
      await probe();
    } catch (err) {
      setActionMessage(formatAppError(err, `Flush outbox (${id})`).message);
    } finally {
      setSyncingId(null);
    }
  }

  async function handleReconcile(id: string) {
    setReconcilingId(id);
    setActionMessage("");
    try {
      const res = await rustApi.reconcileService(id);
      setActionMessage(
        `Reconciled ${id} from Firestore: ${res.upserted ?? 0} upserted, ${res.deleted ?? 0} deleted (${res.remoteCount ?? 0} remote).`,
      );
      await probe();
    } catch (err) {
      setActionMessage(formatAppError(err, `Reconcile (${id})`).message);
    } finally {
      setReconcilingId(null);
    }
  }

  return (
    <PublicLayout title={mode === "microservices" ? "Rust Microservices" : "Service Status"}>
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-10 space-y-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <Badge tone={gatewayUp ? "accent" : "warning"}>
              {gatewayUp ? "API Gateway Connected" : "Gateway Offline — Showing Service Catalog"}
            </Badge>
            <h1 className="text-3xl font-bold tracking-tight text-[#141A16]">
              {mode === "microservices"
                ? "Rust Microservices Mesh"
                : "Platform & Microservices Status"}
            </h1>
            <p className="text-sm text-[#526058] max-w-[64ch]">
              {rustServicesCount} domain-driven Rust (Axum) services with embedded SQLite WAL databases, unified behind the API Gateway and replicated to Cloud Firestore via the Firebase Sync Bridge.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void probe()} loading={loading}>
            <ArrowClockwise size={16} />
            {loading ? "Probing..." : "Refresh probe"}
          </Button>
        </div>

        {probeError && (
          <ErrorBanner
            tone="warning"
            title={probeError.title}
            code={probeError.code}
            message={probeError.message}
            hint={probeError.hint || "Showing the offline service catalog below until the gateway is online."}
            onRetry={() => void probe()}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <StatTile
            label={gatewayUp ? "Total Services" : "Rust Services"}
            value={totalServicesCount}
            meta={
              gatewayUp && gatewayCount > 0
                ? `${rustServicesCount} Rust Axum + ${gatewayCount} Gateway`
                : "Axum HTTP + SQLite WAL"
            }
            icon={<Cpu size={18} />}
          />
          <StatTile
            label="Live Healthy"
            value={gatewayUp ? `${healthyCount}/${services.length}` : "Offline"}
            meta={gatewayUp ? "Real-time /health/services" : "Start gateway on :8080"}
            icon={gatewayUp ? <CheckCircle size={18} /> : <WarningCircle size={18} />}
          />
          <StatTile
            label="Sync Bridge"
            value=":4050"
            meta="Bidirectional Sync Contract v2"
            icon={<Database size={18} />}
          />
          <StatTile
            label="Sync v2 Active"
            value={gatewayUp ? `${v2Count}/${services.length}` : "v2 Ready"}
            meta="Upsert · Delete · Hydrate · Reconcile"
            icon={<ArrowClockwise size={18} />}
          />
          <StatTile
            label="Last Probe"
            value={lastChecked ? new Date(lastChecked).toLocaleTimeString("en-IN") : "—"}
            meta="IST (Asia/Kolkata)"
          />
        </div>

        <Card className="space-y-2 border-[#BAE0F5] bg-[#F5F9FC]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">Sync Contract v2</Badge>
              <span className="text-sm font-bold text-[#141A16]">
                Standardized Bidirectional Firestore &harr; SQLite Sync
              </span>
            </div>
            <span className="text-xs font-mono text-[#526058]">
              /internal/sync-inbound &middot; /internal/reconcile &middot; /sync/status &middot; /sync/trigger
            </span>
          </div>
          <p className="text-xs text-[#526058]">
            Firebase Bridge now forwards <strong>added</strong>, <strong>modified</strong>, and <strong>removed</strong> (delete) events while skipping self-originated echoes. Services on Contract v2 automatically hydrate from Firestore on startup, apply full upserts &amp; deletes, and expose on-demand reconciliation. Note: SQLite services must stay single-instance (<code>max-instances=1</code>).
          </p>
          {actionMessage && (
            <p className="rounded-[8px] border border-[#E2E6E1] bg-white px-3 py-2 text-xs font-medium text-[#141A16]">
              {actionMessage}
            </p>
          )}
        </Card>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} lines={3} />
            ))}
          </div>
        ) : gatewayUp && services.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {services.map((svc) => (
              <Card key={svc.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#526058]">{svc.epic} &middot; :{svc.port}</div>
                    <h2 className="text-base font-bold text-[#141A16]">{svc.name}</h2>
                  </div>
                  <Badge
                    tone={
                      svc.status === "healthy"
                        ? "accent"
                        : svc.status === "degraded"
                          ? "warning"
                          : "danger"
                    }
                  >
                    {svc.status}
                  </Badge>
                </div>
                {svc.error && (
                  <p className="rounded-[8px] border border-[#FECACA] bg-[#FEE2E2]/50 px-2.5 py-1.5 text-xs text-[#991B1B]">
                    {svc.error}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2 text-xs border-t border-[#E2E6E1] pt-3">
                  <div>
                    <div className="text-[#526058]">Runtime</div>
                    <div className="font-semibold text-[#141A16]">{svc.runtime}</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Latency</div>
                    <div className="font-semibold text-[#141A16] tabular-nums">{svc.latencyMs} ms</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Database</div>
                    <div className="font-semibold text-[#141A16]">{svc.database.name}</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Outbox Synced</div>
                    <div className="font-semibold text-[#0C9488] tabular-nums">
                      {svc.firebase.outboxSynced}
                      {svc.firebase.pendingOutbox ? ` (${svc.firebase.pendingOutbox} pending)` : ""}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Inbound / Deletes</div>
                    <div className="font-semibold text-[#141A16] tabular-nums">
                      {svc.firebase.inboundSynced} / {svc.firebase.inboundDeletes ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Reconciles</div>
                    <div className="font-semibold text-[#141A16] tabular-nums">
                      {svc.firebase.reconcileRuns ?? 0}
                    </div>
                  </div>
                </div>
                {svc.id !== "gateway" && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E2E6E1]">
                    <Badge tone={svc.firebase.contractVersion === "v2" ? "accent" : "neutral"}>
                      {svc.firebase.contractVersion === "v2" ? "Sync v2" : "Sync v1"}
                    </Badge>
                    <Badge tone={svc.firebase.capabilities?.inboundDelete ? "accent" : "neutral"}>
                      Delete Sync
                    </Badge>
                    <Badge tone={svc.firebase.capabilities?.startupHydration ? "accent" : "neutral"}>
                      Startup Hydrate
                    </Badge>
                    <Badge tone={svc.firebase.capabilities?.reconcileEndpoint ? "accent" : "neutral"}>
                      Reconcile
                    </Badge>
                  </div>
                )}
                {svc.id !== "gateway" && svc.status === "healthy" && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E2E6E1]">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={syncingId === svc.id}
                      onClick={() => void handleTriggerSync(svc.id)}
                      className="flex-1"
                    >
                      Flush Outbox CDC
                    </Button>
                    {svc.firebase.capabilities?.reconcileEndpoint && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={reconcilingId === svc.id}
                        onClick={() => void handleReconcile(svc.id)}
                        className="flex-1"
                      >
                        Reconcile
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {RUST_SERVICES_CATALOG.map((svc) => (
              <Card key={svc.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#526058]">{svc.epic} &middot; :{svc.port}</div>
                    <h2 className="text-base font-bold text-[#141A16]">{svc.name}</h2>
                  </div>
                  <Badge tone="neutral">{svc.db.split(" ")[0]}</Badge>
                </div>
                <p className="text-xs text-[#526058] leading-relaxed">{svc.role}</p>
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E2E6E1]">
                  {svc.routes.map((r) => (
                    <code
                      key={r}
                      className="rounded-[6px] bg-[#F0F2EF] px-2 py-0.5 text-[11px] font-mono text-[#141A16]"
                    >
                      {r}
                    </code>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </PublicLayout>
  );
}
