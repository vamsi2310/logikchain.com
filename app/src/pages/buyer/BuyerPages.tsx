import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ShoppingBag,
  ShoppingCart,
  Receipt,
  Truck,
  Plus,
  Minus,
  CheckCircle,
  Key,
  MapPin,
  QrCode,
  WarningCircle,
  Storefront,
  XCircle,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, EmptyState, ErrorBanner, Input, Modal, Select, StatTile } from "@/ui/primitives";
import { formatMoney, formatPickupCode, newIdempotencyKey } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { useI18n } from "@/state/locale";
import { rustApi, type ApiGig, type ApiOrder, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback, queryDocuments } from "@/data/firestore";
import { PamphletPreviewModal, type PamphletPreviewItem } from "@/shared/PamphletPreviewModal";

const BUYER_NAV: NavItem[] = [
  { to: "/shop", label: "Gigs", icon: <ShoppingBag size={18} />, end: true },
  { to: "/cart", label: "Cart", icon: <ShoppingCart size={18} /> },
  { to: "/orders", label: "My Orders", icon: <Receipt size={18} /> },
];

const CARTS_KEY = "lc_buyer_carts_by_pamphlet";

export interface SavedPamphletCart {
  gigId: string;
  gigTitle: string;
  villageId: string;
  items: Record<string, number>;
}

function loadPamphletCarts(): Record<string, SavedPamphletCart> {
  try {
    const raw = JSON.parse(localStorage.getItem(CARTS_KEY) || "{}") as Record<string, SavedPamphletCart>;
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function savePamphletCarts(carts: Record<string, SavedPamphletCart>) {
  localStorage.setItem(CARTS_KEY, JSON.stringify(carts));
}

function totalCartCount(carts: Record<string, SavedPamphletCart>): number {
  return Object.values(carts).reduce(
    (sum, c) => sum + Object.values(c.items || {}).reduce((a, b) => a + b, 0),
    0,
  );
}

function normalizeVisibleGigStatus(raw: string | undefined): "scheduled" | "loading" | "running" | "other" {
  const s = String(raw || "").toLowerCase();
  if (s === "scheduled") return "scheduled";
  if (s === "loading") return "loading";
  if (s === "running" || s === "started" || s === "in_transit") return "running";
  return "other";
}

function normalizeBuyerSku(raw: Record<string, unknown>): ApiSku {
  const skuId = String(raw.skuId ?? raw.sku_id ?? raw.productId ?? raw.product_id ?? raw.id ?? "");
  const supplierId = String(raw.supplierId ?? raw.supplier_id ?? "");
  const priceInr = Number(
    raw.priceInr ?? raw.price_inr ?? raw.retailInr ?? raw.retail_inr ?? raw.price ?? 0,
  );
  const warehouseStock = Number(
    raw.warehouseStock ??
      raw.warehouse_stock ??
      raw.availableQty ??
      raw.available_qty ??
      raw.stockQty ??
      raw.stock_qty ??
      raw.stock ??
      0,
  );
  const availableQty = Number(raw.availableQty ?? raw.available_qty ?? warehouseStock);
  let villageIds: string[] = [];
  const rawVillages = raw.villageIds ?? raw.village_ids;
  if (Array.isArray(rawVillages)) {
    villageIds = rawVillages.map(String);
  } else if (typeof rawVillages === "string" && rawVillages.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(rawVillages);
      if (Array.isArray(parsed)) villageIds = parsed.map(String);
    } catch {
      // ignore malformed JSON
    }
  }
  return {
    ...raw,
    skuId,
    supplierId,
    name: String(raw.name ?? skuId),
    category: String(raw.category ?? ""),
    unit: String(raw.unit ?? "unit"),
    hsnCode: String(raw.hsnCode ?? raw.hsn_code ?? ""),
    gstRate: Number(raw.gstRate ?? raw.gst_rate ?? 0),
    mrpInr: Number(raw.mrpInr ?? raw.mrp_inr ?? priceInr),
    priceInr: Number.isFinite(priceInr) ? priceInr : 0,
    wholesaleInr: Number(raw.wholesaleInr ?? raw.wholesale_inr ?? priceInr),
    warehouseStock: Number.isFinite(warehouseStock) ? warehouseStock : 0,
    availableQty: Number.isFinite(availableQty) ? availableQty : 0,
    reservedQty: Number(raw.reservedQty ?? raw.reserved_qty ?? 0),
    gigId: String(raw.gigId ?? raw.gig_id ?? ""),
    villageIds,
  };
}

async function loadNormalizedBuyerSkus(): Promise<ApiSku[]> {
  const bySku = new Map<string, ApiSku>();
  const [fsRes, apiRes] = await Promise.all([
    queryDocuments<Record<string, unknown>>(Col.Products, [], 200).catch(() => ({ rows: [] })),
    rustApi.listProducts().catch(() => ({ products: [] as ApiSku[] })),
  ]);
  for (const row of [...fsRes.rows, ...((apiRes.products || []) as unknown as Record<string, unknown>[])]) {
    const sku = normalizeBuyerSku(row);
    if (!sku.skuId) continue;
    const prev = bySku.get(sku.skuId);
    if (!prev) {
      bySku.set(sku.skuId, sku);
      continue;
    }
    bySku.set(sku.skuId, {
      ...prev,
      ...sku,
      supplierId: sku.supplierId || prev.supplierId,
      priceInr: sku.priceInr > 0 ? sku.priceInr : prev.priceInr,
      mrpInr: sku.mrpInr > 0 ? sku.mrpInr : prev.mrpInr,
      wholesaleInr: sku.wholesaleInr > 0 ? sku.wholesaleInr : prev.wholesaleInr,
    });
  }
  return Array.from(bySku.values());
}

function extractPamphletRawItems(pamphlet: Record<string, unknown> | undefined | null): Array<Record<string, unknown>> {
  if (!pamphlet) return [];
  if (Array.isArray(pamphlet.skuAllocations) && pamphlet.skuAllocations.length > 0) {
    return pamphlet.skuAllocations as Array<Record<string, unknown>>;
  }
  if (Array.isArray(pamphlet.items) && pamphlet.items.length > 0) {
    return pamphlet.items as Array<Record<string, unknown>>;
  }
  return [];
}

async function loadBuyerPamphlets(): Promise<Array<Record<string, unknown>>> {
  const byId = new Map<string, Record<string, unknown>>();
  const [fsRes, apiRes] = await Promise.all([
    queryDocuments<Record<string, unknown>>(Col.Pamphlets, [], 200).catch(() => ({ rows: [] })),
    rustApi.listPamphlets().catch(() => ({ pamphlets: [] as Record<string, unknown>[] })),
  ]);
  for (const row of [...fsRes.rows, ...(apiRes.pamphlets || [])]) {
    const pid = String(row.pamphletId ?? row.id ?? "");
    if (!pid) continue;
    const prev = byId.get(pid);
    if (!prev) {
      byId.set(pid, row);
      continue;
    }
    const prevHasItems = extractPamphletRawItems(prev).length > 0;
    const nextHasItems = extractPamphletRawItems(row).length > 0;
    if (nextHasItems || !prevHasItems) {
      byId.set(pid, { ...prev, ...row });
    }
  }
  return Array.from(byId.values());
}

function findPamphletForGig(
  gig: ApiGig,
  pamphlets: Array<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const rawGig = gig as unknown as Record<string, unknown>;
  const gigId = String(gig.id || rawGig.gigId || "");
  const gigPamphletId = String(gig.pamphletId || rawGig.pamphlet_id || "");
  return pamphlets.find((p) => {
    const pid = String(p.pamphletId || p.id || "");
    const pgid = String(p.gigId || p.gig_id || "");
    return (gigPamphletId !== "" && pid === gigPamphletId) || (gigId !== "" && pgid === gigId);
  });
}

function resolveGigPamphletItems(
  gig: ApiGig,
  pamphlets: Array<Record<string, unknown>>,
  skus: ApiSku[],
  overridePamphlet?: Record<string, unknown> | null,
  orderedBySku?: Record<string, number>,
): PamphletPreviewItem[] {
  const skuById = new Map<string, ApiSku>();
  for (const s of skus) {
    if (s.skuId) skuById.set(s.skuId, s);
  }
  const hasOverrideContent =
    extractPamphletRawItems(overridePamphlet).length > 0 ||
    (Array.isArray(overridePamphlet?.productIds) && (overridePamphlet?.productIds as unknown[]).length > 0);
  const matched = hasOverrideContent ? overridePamphlet ?? undefined : findPamphletForGig(gig, pamphlets);
  const rawItems = extractPamphletRawItems(matched);

  if (rawItems.length > 0) {
    return rawItems
      .map((it) => {
        const skuId = String(it.skuId ?? it.sku_id ?? it.skuCode ?? it.productId ?? it.id ?? "");
        const sku = skuById.get(skuId);
        const allocatedQty = Number(
          it.allocatedQty ?? it.allocated_qty ?? it.qty ?? it.quantity ?? sku?.availableQty ?? sku?.warehouseStock ?? 0,
        );
        const liveOrdered = orderedBySku && Object.prototype.hasOwnProperty.call(orderedBySku, skuId)
          ? Number(orderedBySku[skuId] ?? 0)
          : Number(it.orderedQty ?? it.ordered_qty ?? it.soldQty ?? it.sold_qty ?? 0);
        const unitPriceInr = Number(
          it.unitPriceInr ?? it.unit_price_inr ?? it.priceInr ?? it.price_inr ?? it.price ?? sku?.priceInr ?? 0,
        );
        const mrpRaw = Number(it.mrpInr ?? it.mrp_inr ?? sku?.mrpInr ?? 0);
        return {
          skuId,
          name: String(it.name ?? sku?.name ?? skuId),
          unit: it.unit ? String(it.unit) : sku?.unit,
          allocatedQty: Number.isFinite(allocatedQty) ? Math.max(0, allocatedQty) : 0,
          orderedQty: Number.isFinite(liveOrdered) ? Math.max(0, liveOrdered) : 0,
          unitPriceInr: Number.isFinite(unitPriceInr) ? Math.max(0, unitPriceInr) : 0,
          mrpInr: mrpRaw > 0 ? mrpRaw : undefined,
        };
      })
      .filter((item) => item.skuId !== "");
  }

  if (matched && Array.isArray(matched.productIds) && matched.productIds.length > 0) {
    return (matched.productIds as unknown[])
      .map((pid) => skuById.get(String(pid)))
      .filter((s): s is ApiSku => Boolean(s))
      .map((s) => ({
        skuId: s.skuId,
        name: s.name,
        unit: s.unit,
        allocatedQty: Math.max(0, Number(s.availableQty ?? s.warehouseStock ?? 0)),
        orderedQty: Math.max(0, Number(orderedBySku?.[s.skuId] ?? 0)),
        unitPriceInr: Math.max(0, Number(s.priceInr || 0)),
        mrpInr: s.mrpInr > 0 ? Number(s.mrpInr) : undefined,
      }));
  }

  return skus
    .filter((s) => !s.gigId || s.gigId === gig.id)
    .map((s) => ({
      skuId: s.skuId,
      name: s.name,
      unit: s.unit,
      allocatedQty: Math.max(0, Number(s.availableQty ?? s.warehouseStock ?? 0)),
      orderedQty: Math.max(0, Number(orderedBySku?.[s.skuId] ?? 0)),
      unitPriceInr: Math.max(0, Number(s.priceInr || 0)),
      mrpInr: s.mrpInr > 0 ? Number(s.mrpInr) : undefined,
    }));
}

export function BuyerHomePage() {
  const { profile } = useSession();
  const { t } = useI18n();
  const { push } = useToast();
  const nav = useNavigate();

  const [villageId, setVillageId] = useState(() => localStorage.getItem("lc_buyer_village") || profile?.villageId || "");
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>([]);
  const [serviceable, setServiceable] = useState(true);
  const [serviceMessage, setServiceMessage] = useState("");
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [pamphlets, setPamphlets] = useState<Array<Record<string, unknown>>>([]);
  const [skus, setSkus] = useState<ApiSku[]>([]);
  const [carts, setCarts] = useState<Record<string, SavedPamphletCart>>(loadPamphletCarts);
  const [activeGig, setActiveGig] = useState<ApiGig | null>(null);
  const [activeGigPamphlet, setActiveGigPamphlet] = useState<{ gigId: string; pamphlet: Record<string, unknown> } | null>(null);
  const [orderedBySkuByGig, setOrderedBySkuByGig] = useState<Record<string, Record<string, number>>>({});
  const [search, setSearch] = useState("");

  const loadFeed = useCallback(async (targetVillage: string) => {
    try {
      const [villagesRows, svcRes, gigsRows, skusRows, pamphletsRows] = await Promise.all([
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Villages,
          [],
          async () => (await rustApi.getHierarchy()).villages || [],
          100,
        ),
        targetVillage ? rustApi.checkVillageServiceability(targetVillage).catch(() => null) : Promise.resolve(null),
        fetchCollectionWithFallback<ApiGig>(
          Col.Gigs,
          [],
          async () => (await rustApi.listGigs({ villageId: targetVillage })).gigs || [],
          50,
        ),
        loadNormalizedBuyerSkus(),
        loadBuyerPamphlets(),
      ]);
      if (villagesRows.length > 0) {
        setVillages(
          villagesRows.map((v) => ({
            id: String(v.id || v.villageId || ""),
            name: String(v.name || ""),
            pincode: String(v.pincode || ""),
          })),
        );
      }
      if (svcRes) {
        setServiceable(Boolean(svcRes.serviceable));
        setServiceMessage(String(svcRes.message || ""));
      }
      setGigs(gigsRows);
      setSkus(skusRows);
      setPamphlets(pamphletsRows);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadFeed(villageId);
  }, [villageId, loadFeed]);

  useEffect(() => {
    if (!activeGig) return;
    let cancelled = false;
    const targetGigId = activeGig.id;
    void rustApi
      .getGigStockSummary(targetGigId)
      .then((res) => {
        if (cancelled) return;
        setOrderedBySkuByGig((prev) => ({
          ...prev,
          [targetGigId]: res.orderedBySku || {},
        }));
      })
      .catch(() => {});
    const localPam = findPamphletForGig(activeGig, pamphlets);
    if (extractPamphletRawItems(localPam).length > 0) {
      return () => {
        cancelled = true;
      };
    }
    void rustApi
      .getMerchantGigPamphlet(targetGigId)
      .then((res) => {
        if (cancelled) return;
        const merged: Record<string, unknown> = {
          ...(res.pamphlet || {}),
          items: Array.isArray(res.items) && res.items.length > 0 ? res.items : res.pamphlet?.items,
        };
        if (extractPamphletRawItems(merged).length > 0) {
          setActiveGigPamphlet({ gigId: targetGigId, pamphlet: merged });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeGig, pamphlets]);

  const visibleGigs = gigs.filter((g) => {
    const norm = normalizeVisibleGigStatus(g.status);
    if (norm === "other") return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${g.id} ${g.title} ${(g.stops || []).join(" ")}`.toLowerCase().includes(q);
  });

  function handleVillageChange(nextV: string) {
    setVillageId(nextV);
    localStorage.setItem("lc_buyer_village", nextV);
  }

  function updateGigItemQty(gig: ApiGig, skuId: string, delta: number, name: string, maxStock: number) {
    setCarts((prev) => {
      const existing: SavedPamphletCart = prev[gig.id] || {
        gigId: gig.id,
        gigTitle: gig.title || gig.id,
        villageId,
        items: {},
      };
      const current = existing.items[skuId] || 0;
      if (delta > 0 && current >= maxStock) {
        push(`Maximum available Pamphlet stock (${maxStock}) reached for ${name}.`, "error");
        return prev;
      }
      const nextQty = Math.max(0, current + delta);
      const nextItems = { ...existing.items };
      if (nextQty === 0) delete nextItems[skuId];
      else nextItems[skuId] = nextQty;
      const nextAll = { ...prev };
      if (Object.keys(nextItems).length === 0) delete nextAll[gig.id];
      else nextAll[gig.id] = { ...existing, items: nextItems };
      savePamphletCarts(nextAll);
      return nextAll;
    });
    if (delta > 0) push(`Added ${name} to ${gig.title || gig.id} cart`, "success");
  }

  const allItemsCount = totalCartCount(carts);
  const currentVillageName = villages.find((v) => v.id === villageId)?.name || "your village";

  const activeGigItems: PamphletPreviewItem[] = activeGig
    ? resolveGigPamphletItems(
        activeGig,
        pamphlets,
        skus,
        activeGigPamphlet?.gigId === activeGig.id ? activeGigPamphlet.pamphlet : null,
        orderedBySkuByGig[activeGig.id],
      )
    : [];

  return (
    <WorkspaceLayout
      title="Gigs"
      roleLabel="Buyer"
      navItems={BUYER_NAV}
      actions={
        <Link
          to="/cart"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[#007CB8] px-4 text-xs font-bold text-white whitespace-nowrap hover:bg-[#006396]"
        >
          <ShoppingCart size={16} />
          <span className="tabular-nums">{t("cart")} ({allItemsCount})</span>
        </Link>
      }
    >
      <div className="rounded-[12px] border border-[#BAE0F5] bg-white px-4 py-2.5 text-xs font-medium text-[#141A16] flex flex-wrap items-center justify-between gap-2">
        <span>Easy steps: <strong>1. Tap a Gig</strong> &rarr; <strong>2. Add items from its Pamphlet</strong> &rarr; <strong>3. Pick Merchant shop &amp; order</strong></span>
        <Link to="/orders" className="font-bold text-[#007CB8] hover:underline">
          My Orders &rarr;
        </Link>
      </div>

      <Card className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="buyer-village" className="text-xs font-semibold text-[#141A16]">{t("village")}</label>
            <select
              id="buyer-village"
              value={villageId}
              onChange={(e) => handleVillageChange(e.target.value)}
              className="min-h-[44px] w-full rounded-[8px] border border-[#CBD2C9] bg-white px-3 text-sm font-semibold text-[#141A16]"
            >
              {villages.length === 0 && <option value="">Select village</option>}
              {villages.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.pincode})
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Search Gigs"
            placeholder="Search by Gig name or route..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {!serviceable && serviceMessage && (
          <p className="text-xs font-semibold text-[#92400E]">{serviceMessage}</p>
        )}
      </Card>

      {visibleGigs.length === 0 ? (
        <EmptyState
          icon={<Truck size={24} />}
          title={`No active Gigs for ${currentVillageName}`}
          description="Only scheduled, loading, and running Gigs appear here. Check back soon or pick another village."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleGigs.map((gig) => {
            const norm = normalizeVisibleGigStatus(gig.status) as "scheduled" | "loading" | "running";
            const gigCartCount = Object.values(carts[gig.id]?.items || {}).reduce((a, b) => a + b, 0);
            const rawGig = gig as unknown as Record<string, unknown>;
            const schedStart = String(rawGig.scheduledStartAt || rawGig.startDatetime || "");
            const itemCount = resolveGigPamphletItems(gig, pamphlets, skus).length;
            return (
              <div key={gig.id} onClick={() => setActiveGig(gig)} className="cursor-pointer">
                <Card className="space-y-3 transition-colors hover:border-[#007CB8]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#526058] tabular-nums">{gig.id}</div>
                    <h2 className="text-base font-bold text-[#141A16] truncate">{gig.title || "Delivery Gig"}</h2>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone={norm === "running" ? "accent" : norm === "loading" ? "warning" : "info"}>{norm}</Badge>
                    {gigCartCount > 0 && <Badge tone="warning">{gigCartCount} in cart</Badge>}
                  </div>
                </div>
                <div className="text-xs text-[#526058] space-y-1">
                  {schedStart && <div>Departure: <strong>{schedStart.slice(0, 16).replace("T", " ")}</strong></div>}
                  {(gig.stops || []).length > 0 && <div className="truncate">Stops: {(gig.stops || []).join(" → ")}</div>}
                  <div>{itemCount} Pamphlet item(s) available</div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    className="flex-1 min-h-[44px]"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveGig(gig);
                    }}
                  >
                    Open Pamphlet
                  </Button>
                  {gigCartCount > 0 && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-[44px]"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav(`/cart?gig=${encodeURIComponent(gig.id)}`);
                      }}
                    >
                      Checkout ({gigCartCount})
                    </Button>
                  )}
                </div>
                </Card>
              </div>
            );
          })}
        </div>
      )}

      <PamphletPreviewModal
        open={Boolean(activeGig)}
        onClose={() => setActiveGig(null)}
        title={activeGig ? `${activeGig.title || activeGig.id}` : "Pamphlet"}
        subtitle="Add items to this Pamphlet's cart — each Pamphlet keeps its own separate cart"
        statusLabel={activeGig ? normalizeVisibleGigStatus(activeGig.status) : undefined}
        statusTone={activeGig && normalizeVisibleGigStatus(activeGig.status) === "running" ? "accent" : "info"}
        items={activeGigItems}
        renderItemAction={(item, remainingQty) => {
          if (!activeGig) return null;
          const qty = carts[activeGig.id]?.items[item.skuId] || 0;
          if (qty === 0) {
            return (
              <Button
                type="button"
                size="sm"
                className="min-h-[40px]"
                disabled={!serviceable || remainingQty <= 0}
                onClick={() => updateGigItemQty(activeGig, item.skuId, 1, item.name, remainingQty)}
              >
                <Plus size={14} /> Add
              </Button>
            );
          }
          return (
            <div className="inline-flex items-center gap-1 rounded-[8px] border border-[#007CB8] bg-[#EBF6FC] px-1">
              <button
                type="button"
                aria-label={`Decrease ${item.name}`}
                onClick={() => updateGigItemQty(activeGig, item.skuId, -1, item.name, remainingQty)}
                className="flex h-9 w-9 items-center justify-center rounded text-[#007CB8] hover:bg-white"
              >
                <Minus size={14} />
              </button>
              <span className="min-w-[20px] text-center text-xs font-bold text-[#007CB8] tabular-nums">{qty}</span>
              <button
                type="button"
                aria-label={`Increase ${item.name}`}
                onClick={() => updateGigItemQty(activeGig, item.skuId, 1, item.name, remainingQty)}
                className="flex h-9 w-9 items-center justify-center rounded text-[#007CB8] hover:bg-white"
              >
                <Plus size={14} />
              </button>
            </div>
          );
        }}
        footer={
          activeGig ? (
            <Button
              type="button"
              className="min-h-[44px]"
              disabled={Object.keys(carts[activeGig.id]?.items || {}).length === 0}
              onClick={() => {
                const gid = activeGig.id;
                setActiveGig(null);
                nav(`/cart?gig=${encodeURIComponent(gid)}`);
              }}
            >
              <ShoppingCart size={16} />
              Go to Cart ({Object.values(carts[activeGig.id]?.items || {}).reduce((a, b) => a + b, 0)})
            </Button>
          ) : undefined
        }
      />
    </WorkspaceLayout>
  );
}

export function BuyerCartPage() {
  const { profile } = useSession();
  const { t } = useI18n();
  const nav = useNavigate();
  const { push } = useToast();

  const [carts, setCarts] = useState<Record<string, SavedPamphletCart>>(loadPamphletCarts);
  const cartKeys = Object.keys(carts);
  const queryGig = new URLSearchParams(window.location.search).get("gig") || "";
  const [selectedGigId, setSelectedGigId] = useState(() => (queryGig && carts[queryGig] ? queryGig : cartKeys[0] || ""));

  const [skus, setSkus] = useState<ApiSku[]>([]);
  const [merchants, setMerchants] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState("");
  const [paymentMode, setPaymentMode] = useState<"online" | "cash_on_pickup">("online");
  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState<FormattedError | null>(null);
  const [upiModal, setUpiModal] = useState<{ orderId: string; intentId: string; upiLink: string; amount: number } | null>(null);

  const activeCart = selectedGigId ? carts[selectedGigId] : undefined;

  useEffect(() => {
    if (!activeCart && cartKeys.length > 0) {
      setSelectedGigId(cartKeys[0] || "");
    }
  }, [activeCart, cartKeys]);

  useEffect(() => {
    void loadNormalizedBuyerSkus()
      .then((rows) => {
        if (rows.length) setSkus(rows);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const vId = activeCart?.villageId || localStorage.getItem("lc_buyer_village") || profile?.villageId || "";
    if (!vId) return;
    void rustApi
      .checkVillageServiceability(vId)
      .then((res) => {
        const list = (res.merchants || []).map((m) => ({
          id: String(m.user_id || m.id || ""),
          name: String(m.display_name || m.name || "Merchant Shop"),
        })).filter((m) => m.id);
        setMerchants(list);
        if (list.length > 0 && !list.some((m) => m.id === selectedMerchantId)) {
          setSelectedMerchantId(list[0]?.id || "");
        }
      })
      .catch(() => {});
  }, [activeCart?.villageId, profile?.villageId, selectedMerchantId]);

  const lines = activeCart
    ? skus
        .filter((s) => (activeCart.items[s.skuId] || 0) > 0)
        .map((s) => {
          const qty = activeCart.items[s.skuId] || 0;
          const lineTotal = s.priceInr * qty;
          const taxable = lineTotal / (1 + (s.gstRate || 0) / 100);
          return { ...s, qty, subtotal: lineTotal, gstAmount: lineTotal - taxable };
        })
    : [];

  const goodsTotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const gstTotal = Math.round(lines.reduce((sum, l) => sum + l.gstAmount, 0) * 100) / 100;
  const chosenMerchant = merchants.find((m) => m.id === selectedMerchantId);

  async function placeOrder() {
    if (!activeCart || lines.length === 0) return;
    if (!selectedMerchantId) {
      push("Select a Merchant pickup shop before placing your order.", "error");
      return;
    }
    setPlacing(true);
    setOrderError(null);
    const idempotencyKey = newIdempotencyKey();

    try {
      const res = await rustApi.createOrder(
        {
          buyerId: profile?.id || "",
          merchantId: selectedMerchantId,
          supplierId: lines[0]?.supplierId || undefined,
          gigId: activeCart.gigId,
          paymentType: paymentMode,
          totalAmount: goodsTotal,
          deliveryAddress: {
            villageId: activeCart.villageId || profile?.villageId || "",
            merchantName: chosenMerchant?.name || "Merchant Shop",
            recipientName: profile?.name || "Buyer",
            fulfillmentMode: "merchant_pickup",
            deliveryFee: 0,
          },
          items: lines.map((l) => ({
            skuId: l.skuId,
            name: l.name,
            qty: l.qty,
            unitPrice: l.priceInr,
            hsnCode: l.hsnCode,
            gstRate: l.gstRate,
          })),
        },
        idempotencyKey,
      );

      // Remove only this Pamphlet's cart (preserve other saved Pamphlet carts)
      const nextCarts = { ...carts };
      delete nextCarts[activeCart.gigId];
      savePamphletCarts(nextCarts);
      setCarts(nextCarts);

      if (paymentMode === "online" && res.paymentIntent?.intentId) {
        setUpiModal({
          orderId: res.orderId,
          intentId: String(res.paymentIntent.intentId),
          upiLink: String(res.paymentIntent.upiLink || ""),
          amount: goodsTotal,
        });
        push(`Order ${res.orderId} created — complete UPI QR escrow capture.`, "info");
      } else {
        push(`Order ${res.orderId} placed! Pickup OTP: ${res.handoverOtp}`, "success");
        nav(`/orders/${res.orderId}`);
      }
    } catch (err) {
      const formatted = formatAppError(err, "Order placement");
      setOrderError(formatted);
      push(formatted.message, "error");
    } finally {
      setPlacing(false);
    }
  }

  async function confirmUpiCapture() {
    if (!upiModal) return;
    try {
      await rustApi.capturePaymentIntent(upiModal.intentId, { rrn: `RRN${Date.now()}` });
      push(`UPI Escrow locked for ${upiModal.orderId}!`, "success");
      const target = upiModal.orderId;
      setUpiModal(null);
      nav(`/orders/${target}`);
    } catch (err) {
      push(formatAppError(err, "UPI Capture").message, "error");
    }
  }

  return (
    <WorkspaceLayout title={t("reviewCheckout")} roleLabel="Buyer" navItems={BUYER_NAV}>
      {orderError && (
        <ErrorBanner
          title={orderError.title}
          code={orderError.code}
          message={orderError.message}
          hint={orderError.hint}
          onRetry={() => void placeOrder()}
          onDismiss={() => setOrderError(null)}
        />
      )}

      {upiModal ? (
        <Card className="max-w-lg mx-auto space-y-4 border-[#BAE0F5]">
          <div className="flex items-center justify-between">
            <Badge tone="accent">Dynamic UPI QR</Badge>
            <span className="text-xs font-mono text-[#526058]">{upiModal.intentId}</span>
          </div>
          <div className="flex items-center gap-4 rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-[8px] border border-[#CBD2C9] bg-white text-[#007CB8]">
              <QrCode size={52} />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="text-sm font-bold text-[#141A16]">Pay {formatMoney(upiModal.amount)}</div>
              <p className="text-xs text-[#526058]">Order {upiModal.orderId}</p>
              <p className="text-[11px] font-mono text-[#526058] truncate">{upiModal.upiLink}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button className="flex-1 min-h-[44px]" onClick={() => void confirmUpiCapture()}>
              <CheckCircle size={16} />
              Confirm UPI Payment
            </Button>
            <Button variant="secondary" className="min-h-[44px]" onClick={() => nav(`/orders/${upiModal.orderId}`)}>
              Pay later
            </Button>
          </div>
        </Card>
      ) : cartKeys.length === 0 ? (
        <EmptyState
          icon={<ShoppingCart size={24} />}
          title="Your carts are empty"
          description="Open any scheduled or running Gig to add items from its Pamphlet."
          action={
            <Link
              to="/shop"
              className="inline-flex min-h-[44px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
            >
              Browse Gigs
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {cartKeys.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {cartKeys.map((gid) => {
                const c = carts[gid];
                if (!c) return null;
                const cnt = Object.values(c.items || {}).reduce((a, b) => a + b, 0);
                return (
                  <button
                    key={gid}
                    type="button"
                    onClick={() => setSelectedGigId(gid)}
                    className={`min-h-[40px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                      selectedGigId === gid
                        ? "border-[#007CB8] bg-[#007CB8] text-white"
                        : "border-[#CBD2C9] bg-white text-[#526058]"
                    }`}
                  >
                    {c.gigTitle} ({cnt})
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <Card className="lg:col-span-7 divide-y divide-[#E2E6E1]" padding="p-0">
              {lines.map((l) => (
                <div key={l.skuId} className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-bold text-[#141A16]">{l.name}</div>
                    <div className="text-xs text-[#526058] tabular-nums">
                      {l.qty} &times; {formatMoney(l.priceInr)} · HSN {l.hsnCode} ({l.gstRate}% GST)
                    </div>
                  </div>
                  <div className="text-sm font-bold text-[#141A16] tabular-nums">
                    {formatMoney(l.subtotal)}
                  </div>
                </div>
              ))}
            </Card>

            <Card className="lg:col-span-5 space-y-5">
              <div className="space-y-2">
                <h2 className="text-base font-bold text-[#141A16]">Select Merchant Pickup Shop</h2>
                <Select
                  label="Pickup Shop"
                  value={selectedMerchantId}
                  onChange={(e) => setSelectedMerchantId(e.target.value)}
                >
                  {merchants.length === 0 && <option value="">No shops available</option>}
                  {merchants.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
                <div className="flex items-center gap-1.5 text-xs text-[#007CB8] font-medium">
                  <Storefront size={14} />
                  <span>Shop pickup only (Free) · Cancel anytime before OTP handover</span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-[#141A16]">Payment method</label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "online", label: "UPI Escrow" },
                      { id: "cash_on_pickup", label: "Cash on Pickup" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentMode(m.id)}
                      className={`min-h-[44px] rounded-[8px] border px-3 text-xs font-semibold transition-colors ${
                        paymentMode === m.id
                          ? "border-[#007CB8] bg-[#EBF6FC] text-[#007CB8]"
                          : "border-[#CBD2C9] bg-white text-[#526058]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-t border-[#E2E6E1] pt-3 space-y-1.5 text-xs text-[#526058]">
                <div className="flex justify-between tabular-nums">
                  <span>Items subtotal (incl. {formatMoney(gstTotal, "₹", { invoice: true })} GST)</span>
                  <span>{formatMoney(goodsTotal)}</span>
                </div>
                <div className="flex justify-between text-base font-bold text-[#141A16] pt-1.5 border-t border-[#E2E6E1] tabular-nums">
                  <span>Total payable</span>
                  <span>{formatMoney(goodsTotal)}</span>
                </div>
              </div>

              <Button size="lg" className="w-full min-h-[48px]" onClick={() => void placeOrder()} loading={placing}>
                <CheckCircle size={18} />
                {placing ? "Placing order..." : t("confirmOrder")}
              </Button>
            </Card>
          </div>
        </div>
      )}
    </WorkspaceLayout>
  );
}

export function BuyerOrdersPage() {
  const { t } = useI18n();
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void rustApi
      .listOrders()
      .then((res) => {
        setOrders(res.orders || []);
      })
      .catch(() => {
        setOrders([]);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <WorkspaceLayout title={t("myOrders")} roleLabel="Buyer" navItems={BUYER_NAV}>
      {loading ? (
        <div className="text-sm text-[#526058]">Loading orders...</div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<Receipt size={24} />}
          title="No orders yet"
          description="Open any scheduled or running Gig to order from its Pamphlet."
          action={
            <Link
              to="/shop"
              className="inline-flex min-h-[44px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
            >
              Browse Gigs
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {orders.map((o) => (
            <Card key={o.order_id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{o.order_id}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{o.merchant_name || "Merchant Shop"}</h2>
                </div>
                <Badge
                  tone={
                    o.status.toLowerCase() === "delivered" || o.status === "ready_for_pickup"
                      ? "accent"
                      : o.status.toLowerCase() === "cancelled" || o.status.toLowerCase() === "rto_initiated"
                        ? "danger"
                        : "info"
                  }
                >
                  {o.status.replace(/_/g, " ")}
                </Badge>
              </div>
              <p className="text-xs text-[#526058]">
                {o.items.map((i) => `${i.name || i.skuId} × ${i.qty}`).join(", ")}
              </p>
              <div className="flex items-center justify-between text-xs text-[#526058]">
                <span>Merchant Shop Pickup</span>
                <span>{o.payment_type === "online" ? "UPI Escrow" : "Cash on Pickup"}</span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E2E6E1]">
                <span className="text-sm font-bold text-[#141A16] tabular-nums">
                  {formatMoney(o.total_amount)}
                </span>
                <Link
                  to={`/orders/${o.order_id}`}
                  className="text-xs font-semibold text-[#007CB8] hover:underline"
                >
                  Track, invoice &amp; Pickup OTP &rarr;
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </WorkspaceLayout>
  );
}

export function BuyerOrderDetailPage() {
  const { orderId } = useParams();
  const { push } = useToast();
  const [order, setOrder] = useState<ApiOrder | null>(null);
  const [returns, setReturns] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [issueReason, setIssueReason] = useState("");
  const [refundReq, setRefundReq] = useState("");
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    try {
      const res = await rustApi.getOrder(orderId);
      setOrder(res.order);
      setReturns(res.returns || []);
    } catch {
      setOrder(null);
      setReturns([]);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  if (loading) {
    return (
      <WorkspaceLayout title="Loading Order..." roleLabel="Buyer" navItems={BUYER_NAV}>
        <Card>Loading order details...</Card>
      </WorkspaceLayout>
    );
  }

  if (!order) {
    return (
      <WorkspaceLayout title="Order Not Found" roleLabel="Buyer" navItems={BUYER_NAV}>
        <ErrorBanner
          title="Order not found"
          code="ORDER_NOT_FOUND"
          message={`No order matching ID "${orderId ?? ""}" exists in your account.`}
          hint="Return to My Orders to view your active orders."
        />
        <Link
          to="/orders"
          className="inline-flex min-h-[44px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
        >
          Back to orders
        </Link>
      </WorkspaceLayout>
    );
  }

  const normalizedStatus = order.status.toLowerCase();
  const isTerminal = normalizedStatus === "delivered" || normalizedStatus === "cancelled" || normalizedStatus === "rto_initiated";
  const canPayOnline = !isTerminal && (order.payment_type === "cash_on_pickup" || order.payment_type === "cod");

  async function handlePayOnlineNow() {
    if (!order) return;
    setBusy(true);
    try {
      await rustApi.payOrderOnline(order.order_id);
      await loadOrder();
      push("Switched to UPI Escrow! No cash needed at pickup.", "success");
    } catch (err) {
      push(formatAppError(err, "Pay online").message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!order) return;
    setBusy(true);
    try {
      await rustApi.cancelOrder(order.order_id, {
        reason: cancelReason.trim() || "Cancelled/declined by buyer in Web App",
      });
      setCancelModalOpen(false);
      setCancelReason("");
      await loadOrder();
      push(
        "Order cancelled. Pre-dispatch stock is restored; post-arrival declines are flagged for Merchant/Supplier return reconciliation.",
        "success",
      );
    } catch (err) {
      push(formatAppError(err, "Cancel order").message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleReportIssue(e: FormEvent) {
    e.preventDefault();
    if (!order || !issueReason.trim()) return;
    setBusy(true);
    try {
      const amount = Number(refundReq) || order.total_amount;
      await Promise.all([
        rustApi.initiateReturn(order.order_id, {
          reason: issueReason.trim(),
          lineItems: order.items.slice(0, 1),
          refundAmount: amount,
        }),
        rustApi.createDispute({
          orderId: order.order_id,
          transactionId: order.payment_intent_id || order.order_id,
          userId: order.buyer_id,
          amount,
          reason: issueReason.trim(),
        }),
      ]);
      setIssueReason("");
      setRefundReq("");
      await loadOrder();
      push("Return & 24-hour SLA dispute submitted.", "success");
    } catch (err) {
      push(formatAppError(err, "Raise return/dispute").message, "error");
    } finally {
      setBusy(false);
    }
  }

  const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
  const pickupExpiryAt = String((order as unknown as Record<string, unknown>).pickup_expiry_at || "");

  return (
    <WorkspaceLayout title={`Order ${order.order_id}`} roleLabel="Buyer" navItems={BUYER_NAV}>
      {isOffline && (
        <ErrorBanner
          tone="warning"
          title="Offline — Read-Only Mode"
          message="Showing your cached order details and Pickup OTP. Live connection is required to pay online, cancel, or submit a return/dispute."
        />
      )}
      {String((order as unknown as Record<string, unknown>).gig_status || "").toLowerCase() === "suspended" && (
        <ErrorBanner
          tone="warning"
          title="Paused / Delayed"
          message="The delivery Gig carrying this order is temporarily paused. You can still cancel/decline this order anytime before Pickup OTP handover."
        />
      )}
      {order.status.toLowerCase() === "ready_for_pickup" && (
        <ErrorBanner
          tone="warning"
          title="Collect Within 48 Hours"
          message={`Unclaimed orders auto-cancel 48 hours after shop arrival${pickupExpiryAt ? ` (by ${new Date(pickupExpiryAt).toLocaleString()})` : ""}. Reminders are sent at 24h, 12h, and 6h before closure.`}
        />
      )}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <StatTile label="Total Amount" value={formatMoney(order.total_amount)} meta={order.payment_type.replace(/_/g, " ")} />
        <StatTile label="Status" value={order.status.replace(/_/g, " ")} meta="Merchant Shop Pickup" />
        <StatTile label="Payment" value={(order.escrow_status || "pending").replace(/_/g, " ")} meta={order.payment_type.replace(/_/g, " ")} />
        <StatTile label="Pickup OTP" value={formatPickupCode(order.handover_otp || "482915")} meta="Show at Merchant shop" icon={<Key size={18} />} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">Tax Invoice &amp; Items ({order.invoice_number || "INV-2026"})</h2>
            {order.credit_note_number && <Badge tone="warning">Credit Note: {order.credit_note_number}</Badge>}
          </div>

          <div className="divide-y divide-[#E2E6E1] border-y border-[#E2E6E1]">
            {order.items.map((item, idx) => (
              <div key={`${item.skuId}-${idx}`} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-semibold text-[#141A16]">{item.name || item.skuId}</div>
                  <div className="text-xs text-[#526058]">
                    Qty {item.qty} &times; {formatMoney(item.unitPrice)} · HSN {item.hsnCode || "1006"} · GST {item.gstRate ?? 0}%
                  </div>
                </div>
                <span className="font-bold tabular-nums">{formatMoney(item.qty * item.unitPrice)}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs text-[#526058] tabular-nums">
            <div>Taxable: <strong className="text-[#141A16]">{formatMoney(order.sub_total ?? order.total_amount)}</strong></div>
            <div>CGST: <strong className="text-[#141A16]">{formatMoney(order.cgst_amount ?? 0, "₹", { invoice: true })}</strong></div>
            <div>SGST: <strong className="text-[#141A16]">{formatMoney(order.sgst_amount ?? 0, "₹", { invoice: true })}</strong></div>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-[#526058]">
            <MapPin size={14} className="text-[#007CB8]" />
            <span>Gig: <span className="font-mono text-[#141A16]">{order.gig_id}</span> · Shop: {order.merchant_name}</span>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            {canPayOnline && (
              <Button className="min-h-[44px]" loading={busy} onClick={() => void handlePayOnlineNow()}>
                <QrCode size={16} />
                Pay Online Now
              </Button>
            )}
            {!isTerminal && (
              <Button variant="danger" className="min-h-[44px]" disabled={busy} onClick={() => setCancelModalOpen(true)}>
                <XCircle size={16} />
                Cancel / Decline Order
              </Button>
            )}
          </div>
          {!isTerminal && (
            <p className="text-[11px] text-[#526058]">
              You can cancel or decline anytime before Pickup OTP handover. Ready-for-pickup orders are held for 48 hours at the Merchant shop.
            </p>
          )}
        </Card>

        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center gap-2 text-[#B45309]">
            <WarningCircle size={18} />
            <h2 className="text-sm font-bold text-[#141A16]">Return or Dispute (24h after pickup)</h2>
          </div>
          <form onSubmit={handleReportIssue} className="space-y-3">
            <Input
              label="Issue or damaged item reason"
              placeholder="e.g. Damaged pouch at pickup"
              value={issueReason}
              onChange={(e) => setIssueReason(e.target.value)}
            />
            <Input
              label="Refund amount (₹)"
              type="number"
              placeholder={String(order.total_amount)}
              value={refundReq}
              onChange={(e) => setRefundReq(e.target.value)}
            />
            <Button type="submit" variant="secondary" className="min-h-[44px]" loading={busy}>
              Submit return &amp; dispute
            </Button>
          </form>

          {returns.length > 0 && (
            <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
              <div className="text-xs font-semibold text-[#526058]">Recorded Returns</div>
              {returns.map((r) => (
                <div key={String(r.return_id)} className="rounded-[8px] bg-[#F7F8F6] p-2.5 text-xs flex justify-between">
                  <span>{String(r.reason)}</span>
                  <Badge tone="warning">{String(r.status)}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={cancelModalOpen}
        title="Confirm Order Cancellation"
        subtitle={`Order ${order.order_id} · ${formatMoney(order.total_amount)}`}
        onClose={() => {
          if (!busy) setCancelModalOpen(false);
        }}
      >
        <div className="space-y-4">
          <ErrorBanner
            tone="danger"
            title="This action cannot be undone"
            message={`Once cancelled, order ${order.order_id} (${formatMoney(order.total_amount)}) is permanently closed and cannot be reopened. Pre-dispatch stock will be restored; post-arrival declines are flagged for Merchant/Supplier return reconciliation.`}
          />
          <Input
            label="Reason (optional)"
            placeholder="e.g., Changed my mind, ordered by mistake..."
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px]"
              disabled={busy}
              onClick={() => setCancelModalOpen(false)}
            >
              Keep Order
            </Button>
            <Button
              type="button"
              variant="danger"
              className="min-h-[44px]"
              loading={busy}
              onClick={() => void handleCancel()}
            >
              <XCircle size={16} />
              Yes, Cancel Order
            </Button>
          </div>
        </div>
      </Modal>
    </WorkspaceLayout>
  );
}
