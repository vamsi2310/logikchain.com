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

  const healthyCount = services.filter((s) => s.status === "healthy").length;

  async function handleTriggerSync(id: string) {
    setSyncingId(id);
    try {
      await rustApi.triggerServiceSync(id);
      await probe();
    } catch {
      // ignore
    } finally {
      setSyncingId(null);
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
              12 domain-driven Rust (Axum) services with embedded SQLite WAL databases, unified behind the API Gateway and replicated to Cloud Firestore via the Firebase Sync Bridge.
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatTile
            label="Rust Services"
            value={RUST_SERVICES_CATALOG.length}
            meta="Axum HTTP + SQLite WAL"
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
            meta="Transactional Outbox -> Firestore"
            icon={<Database size={18} />}
          />
          <StatTile
            label="Last Probe"
            value={lastChecked ? new Date(lastChecked).toLocaleTimeString("en-IN") : "—"}
            meta="IST (Asia/Kolkata)"
          />
        </div>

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
                    </div>
                  </div>
                </div>
                {svc.id !== "gateway" && svc.status === "healthy" && (
                  <div className="pt-2 border-t border-[#E2E6E1]">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={syncingId === svc.id}
                      onClick={() => void handleTriggerSync(svc.id)}
                      className="w-full"
                    >
                      Flush Outbox CDC
                    </Button>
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
