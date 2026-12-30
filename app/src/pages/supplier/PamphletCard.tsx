import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardText, Cube, CurrencyInr, Eye, Package, PencilSimple, Plus } from "@phosphor-icons/react";
import { Badge, Button, Card, Input } from "@/ui/primitives";
import { formatMoney } from "@/format";
import type { ApiSku } from "@/api/microservices";
import { PamphletPreviewModal, type PamphletPreviewItem } from "@/shared/PamphletPreviewModal";

export interface PamphletMetrics {
  totalValueInr: number;
  totalWeightKg: number;
  totalVolumeL: number;
  itemCount: number;
}

function skuUnitVolumeL(sku: ApiSku | undefined): number {
  if (!sku) return 0;
  const raw = sku as unknown as Record<string, unknown>;
  const dims = raw.dimensions as { length?: number; width?: number; height?: number; unit?: string } | undefined;
  if (dims && dims.length && dims.width && dims.height) {
    const l = Number(dims.length);
    const w = Number(dims.width);
    const h = Number(dims.height);
    if (Number.isFinite(l) && Number.isFinite(w) && Number.isFinite(h) && l > 0 && w > 0 && h > 0) {
      const unit = String(dims.unit || "cm").trim().toLowerCase();
      const factorToCm =
        unit === "m"
          ? 100
          : unit === "mm"
            ? 0.1
            : unit === "in"
              ? 2.54
              : unit === "ft"
                ? 30.48
                : 1; // cm default
      return (l * factorToCm * w * factorToCm * h * factorToCm) / 1000;
    }
  }
  const vol = Number(raw.unitVolumeL ?? raw.volumeL ?? 0);
  return Number.isFinite(vol) ? vol : 0;
}

export function computePamphletMetrics(
  selectedQty: Record<string, number>,
  products: ApiSku[],
): PamphletMetrics {
  let totalValueInr = 0;
  let totalWeightKg = 0;
  let totalVolumeL = 0;
  let itemCount = 0;

  for (const [skuId, qty] of Object.entries(selectedQty)) {
    if (qty <= 0) continue;
    itemCount += 1;
    const sku = products.find((p) => p.skuId === skuId);
    const raw = sku as unknown as Record<string, unknown> | undefined;
    const price = Number(sku?.priceInr ?? 0);
    const weight = Number(raw?.unitWeightKg ?? raw?.weightKg ?? 1);
    const vol = skuUnitVolumeL(sku);
    totalValueInr += qty * price;
    totalWeightKg += qty * weight;
    totalVolumeL += qty * vol;
  }

  return { totalValueInr, totalWeightKg, totalVolumeL, itemCount };
}

function MetricsStrip({ metrics }: { metrics: PamphletMetrics }) {
  return (
    <div className="grid grid-cols-3 gap-3 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-3 text-xs">
      <div className="space-y-0.5">
        <div className="flex items-center gap-1 text-[#526058]">
          <CurrencyInr size={14} /> Total Value
        </div>
        <div className="font-bold text-[#141A16] tabular-nums">{formatMoney(metrics.totalValueInr)}</div>
      </div>
      <div className="space-y-0.5">
        <div className="flex items-center gap-1 text-[#526058]">
          <Package size={14} /> Total Weight
        </div>
        <div className="font-bold text-[#141A16] tabular-nums">{metrics.totalWeightKg.toFixed(1)} kg</div>
      </div>
      <div className="space-y-0.5">
        <div className="flex items-center gap-1 text-[#526058]">
          <Cube size={14} /> Total Volume
        </div>
        <div className="font-bold text-[#141A16] tabular-nums">{metrics.totalVolumeL.toFixed(2)} L</div>
      </div>
    </div>
  );
}

function SkuChecklist({
  products,
  selectedQty,
  onToggle,
  onQtyChange,
}: {
  products: ApiSku[];
  selectedQty: Record<string, number>;
  onToggle: (sku: ApiSku) => void;
  onQtyChange: (skuId: string, qty: number) => void;
}) {
  return (
    <div className="rounded-[10px] border border-[#E2E6E1] divide-y divide-[#E2E6E1] max-h-60 overflow-y-auto">
      {products.length === 0 ? (
        <div className="p-4 text-xs text-[#526058]">No inventory SKUs found. Add SKUs on the Inventory page first.</div>
      ) : (
        products.map((s) => {
          const checked = s.skuId in selectedQty;
          return (
            <div key={s.skuId} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(s)}
                  className="accent-[#10182C] h-4 w-4"
                />
                <span className="font-semibold text-[#141A16]">{s.name}</span>
                <span className="text-[#526058]">
                  ({formatMoney(s.priceInr)} &middot; Stock: {s.availableQty})
                </span>
              </label>
              {checked && (
                <div className="flex items-center gap-2">
                  <span className="text-[#526058]">Qty:</span>
                  <input
                    type="number"
                    min={1}
                    value={selectedQty[s.skuId] ?? 1}
                    onChange={(e) => onQtyChange(s.skuId, Math.max(1, Number(e.target.value || 1)))}
                    className="min-h-[44px] w-20 rounded-[8px] border border-[#CBD2C9] px-2.5 py-2 text-xs"
                  />
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

export function UnifiedPamphletCard({
  pamphlet,
  products,
  onSaveEdit,
}: {
  pamphlet: Record<string, unknown>;
  products: ApiSku[];
  onSaveEdit: (payload: {
    id: string;
    title: string;
    content: string;
    skuAllocations: Array<{ skuId: string; qty: number }>;
  }) => Promise<void>;
}) {
  const allocs = Array.isArray(pamphlet.skuAllocations)
    ? (pamphlet.skuAllocations as Array<{ skuId: string; qty: number }>)
    : [];
  const initialMap: Record<string, number> = {};
  for (const a of allocs) initialMap[a.skuId] = a.qty;

  const cardRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const originRectRef = useRef<DOMRect | null>(null);
  const formId = `pam-edit-${String(pamphlet.id)}`;

  const [editing, setEditing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [title, setTitle] = useState(String(pamphlet.title || ""));
  const [content, setContent] = useState(String(pamphlet.content || ""));
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>(initialMap);

  const metrics = computePamphletMetrics(editing ? selectedQty : initialMap, products);

  function openEditPopup() {
    setTitle(String(pamphlet.title || ""));
    setContent(String(pamphlet.content || ""));
    const latestMap: Record<string, number> = {};
    for (const a of allocs) latestMap[a.skuId] = a.qty;
    setSelectedQty(latestMap);
    setSaveError(null);
    originRectRef.current = cardRef.current?.getBoundingClientRect() ?? null;
    setEditing(true);
  }

  async function closeEditPopup() {
    const popupEl = popupRef.current;
    const origin = originRectRef.current ?? cardRef.current?.getBoundingClientRect() ?? null;
    if (popupEl && origin) {
      const target = popupEl.getBoundingClientRect();
      const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
      const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
      const sx = Math.max(0.25, origin.width / Math.max(1, target.width));
      const sy = Math.max(0.25, origin.height / Math.max(1, target.height));
      try {
        await popupEl.animate(
          [
            { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
            { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0 },
          ],
          { duration: 220, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
        ).finished;
      } catch {
        // Ignore if unmounted mid-animation
      }
    }
    setEditing(false);
  }

  useLayoutEffect(() => {
    if (!editing) return;
    const popupEl = popupRef.current;
    const origin = originRectRef.current;
    if (!popupEl || !origin) return;
    const target = popupEl.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
    const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
    const sx = Math.max(0.25, origin.width / Math.max(1, target.width));
    const sy = Math.max(0.25, origin.height / Math.max(1, target.height));
    popupEl.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.7 },
        { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" },
    );
  }, [editing]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const skuAllocations = Object.entries(selectedQty).map(([skuId, qty]) => ({ skuId, qty }));
    if (!title.trim() || skuAllocations.length === 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveEdit({
        id: String(pamphlet.id),
        title: title.trim(),
        content: content.trim() || "Inventory manifest pamphlet",
        skuAllocations,
      });
      await closeEditPopup();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save pamphlet changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div ref={cardRef}>
        <Card padding="p-4" className="space-y-3 transition-colors hover:border-[#0A7B71]/50">
          <div
            className="flex items-start justify-between gap-2 cursor-pointer"
            onClick={openEditPopup}
            title="Click to edit pamphlet"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ClipboardText size={16} className="text-[#0A7B71] shrink-0" />
                <span className="font-bold text-[#141A16] truncate">{String(pamphlet.title || pamphlet.id)}</span>
              </div>
              {String(pamphlet.content || "").trim() && (
                <div className="text-xs text-[#526058] mt-0.5 line-clamp-2">{String(pamphlet.content)}</div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
              <Badge tone="accent">{String(pamphlet.status || "active")}</Badge>
              <Button size="sm" variant="secondary" onClick={() => setPreviewing(true)}>
                <Eye size={14} />
                Preview
              </Button>
              <Button size="sm" variant="secondary" onClick={openEditPopup}>
                <PencilSimple size={14} />
                Edit
              </Button>
            </div>
          </div>

          <MetricsStrip metrics={metrics} />

          <div className="flex flex-wrap gap-1.5">
            {allocs.map((a) => {
              const sku = products.find((p) => p.skuId === a.skuId);
              return (
                <Badge key={a.skuId} tone="neutral">
                  {sku ? sku.name : a.skuId} &times; {a.qty}
                </Badge>
              );
            })}
          </div>
        </Card>
      </div>

      <PamphletPreviewModal
        open={previewing}
        onClose={() => setPreviewing(false)}
        title={String(pamphlet.title || pamphlet.id)}
        subtitle="Preview — identical to the view shown to Driver, Merchant, and Buyer (dynamic stock based on orders)"
        statusLabel={String(pamphlet.status || "active")}
        statusTone="accent"
        items={allocs.map((a): PamphletPreviewItem => {
          const sku = products.find((p) => p.skuId === a.skuId);
          const rawAlloc = a as unknown as Record<string, unknown>;
          return {
            skuId: a.skuId,
            name: sku ? sku.name : a.skuId,
            unit: sku?.unit,
            allocatedQty: Number(a.qty || 0),
            orderedQty: Number(rawAlloc.orderedQty ?? rawAlloc.soldQty ?? 0),
            unitPriceInr: Number(sku?.priceInr ?? rawAlloc.unitPriceInr ?? 0),
            mrpInr: sku?.mrpInr ? Number(sku.mrpInr) : undefined,
          };
        })}
      />

      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => void closeEditPopup()}
        >
          <div
            ref={popupRef}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E6E1] bg-white p-3.5 sm:p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#141A16] truncate">
                  {title.trim() || String(pamphlet.title || "Untitled Pamphlet")}
                </h3>
              </div>
              <div className="flex items-center justify-end gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="px-2.5 text-xs"
                  onClick={() => void closeEditPopup()}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form={formId}
                  size="sm"
                  className="px-3 text-xs"
                  loading={saving}
                  disabled={!title.trim() || Object.keys(selectedQty).length === 0}
                >
                  Save
                </Button>
              </div>
            </div>

            {saveError && (
              <div
                role="alert"
                className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]"
              >
                {saveError}
              </div>
            )}

            <form id={formId} onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Pamphlet Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
                <Input label="Description" value={content} onChange={(e) => setContent(e.target.value)} />
              </div>
              <MetricsStrip metrics={metrics} />
              <SkuChecklist
                products={products}
                selectedQty={selectedQty}
                onToggle={(s) =>
                  setSelectedQty((prev) => {
                    const next = { ...prev };
                    if (s.skuId in next) delete next[s.skuId];
                    else next[s.skuId] = Math.min(20, Math.max(1, s.availableQty || 10));
                    return next;
                  })
                }
                onQtyChange={(skuId, qty) => setSelectedQty((prev) => ({ ...prev, [skuId]: qty }))}
              />
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export function PamphletCreatorCard({
  products,
  publishing,
  onCreate,
  onCancel,
}: {
  products: ApiSku[];
  publishing: boolean;
  onCreate: (payload: {
    title: string;
    content: string;
    skuAllocations: Array<{ skuId: string; qty: number }>;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});

  const metrics = computePamphletMetrics(selectedQty, products);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const skuAllocations = Object.entries(selectedQty).map(([skuId, qty]) => ({ skuId, qty }));
    if (!title.trim() || skuAllocations.length === 0) return;
    await onCreate({
      title: title.trim(),
      content: content.trim() || "Inventory manifest pamphlet",
      skuAllocations,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input label="Pamphlet Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Morning Staples Run" required />
        <Input label="Description" value={content} onChange={(e) => setContent(e.target.value)} placeholder="Grains, oils & staples manifest" />
      </div>

      <MetricsStrip metrics={metrics} />

      <SkuChecklist
        products={products}
        selectedQty={selectedQty}
        onToggle={(s) =>
          setSelectedQty((prev) => {
            const next = { ...prev };
            if (s.skuId in next) delete next[s.skuId];
            else next[s.skuId] = Math.min(20, Math.max(1, s.availableQty || 10));
            return next;
          })
        }
        onQtyChange={(skuId, qty) => setSelectedQty((prev) => ({ ...prev, [skuId]: qty }))}
      />

      <div className="flex items-center justify-between pt-2 border-t border-[#E2E6E1]">
        <span className="text-xs text-[#526058]">
          Selected: <strong>{metrics.itemCount}</strong> inventory items
        </span>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={publishing} disabled={!title.trim() || metrics.itemCount === 0}>
            <Plus size={16} />
            Publish Pamphlet
          </Button>
        </div>
      </div>
    </form>
  );
}
