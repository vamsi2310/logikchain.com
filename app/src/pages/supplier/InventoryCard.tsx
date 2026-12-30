import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Package, PencilSimple, Plus } from "@phosphor-icons/react";
import { Badge, Button, Card, Input, Select } from "@/ui/primitives";
import { formatMoney } from "@/format";
import { resolveImageUrl, uploadProductImage } from "@/storage";
import type { ApiSku } from "@/api/microservices";

export interface UnitOption {
  unitId: string;
  label: string;
  symbol: string;
  unitType: "weight" | "volume" | "length";
  conversionToBase: number;
  weightKg: number;
}

export interface InventoryFormValues {
  skuId: string;
  name: string;
  category: string;
  unit: string;
  unitValue: string;
  dimLength: string;
  dimWidth: string;
  dimHeight: string;
  dimUnit: string;
  priceInr: string;
  wholesaleInr: string;
  qty: string;
  imageUrl: string;
  isPerishable: boolean;
  needsRefrigeration: boolean;
  isFragile: boolean;
  needsServedHot: boolean;
}

function CompactImagePicker({
  supplierId,
  productId,
  imageUrl,
  onChange,
  onError,
}: {
  supplierId: string;
  productId: string;
  imageUrl: string;
  onChange: (url: string) => void;
  onError: (msg: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const resolved = resolveImageUrl(imageUrl);

  async function handleFileChange(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadProductImage(supplierId, productId, file);
      onChange(res.downloadUrl);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to upload product image.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <label
      className="relative h-14 w-14 shrink-0 cursor-pointer overflow-visible rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] flex items-center justify-center group"
      title={uploading ? "Uploading image..." : "Upload product image"}
    >
      {resolved ? (
        <img src={resolved} alt="SKU" className="h-full w-full rounded-xl object-cover" />
      ) : (
        <Package size={22} className="text-[#94A39B]" />
      )}
      <span className="absolute -bottom-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-[#E2E6E1] bg-white text-[#141A16] shadow-sm group-hover:border-[#0A7B71] group-hover:text-[#0A7B71]">
        <PencilSimple size={12} />
      </span>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        disabled={uploading}
        onChange={(e) => void handleFileChange(e.target.files?.[0])}
      />
    </label>
  );
}

function InventoryFormFields({
  supplierId,
  productId,
  values,
  setValues,
  categories,
  unitOptions,
  onImageError,
}: {
  supplierId: string;
  productId: string;
  values: InventoryFormValues;
  setValues: (v: InventoryFormValues) => void;
  categories: string[];
  unitOptions: UnitOption[];
  onImageError: (msg: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <CompactImagePicker
          supplierId={supplierId}
          productId={values.skuId || productId}
          imageUrl={values.imageUrl}
          onChange={(url) => setValues({ ...values, imageUrl: url })}
          onError={onImageError}
        />
        <div className="w-36">
          <Input
            label="SKU ID"
            placeholder="SKU-101"
            value={values.skuId}
            onChange={(e) => setValues({ ...values, skuId: e.target.value })}
            required
          />
        </div>
        <div className="flex-1 min-w-[160px]">
          <Input
            label="SKU Name"
            placeholder="e.g. Organic Jaggery Block (5 kg)"
            value={values.name}
            onChange={(e) => setValues({ ...values, name: e.target.value })}
            required
          />
        </div>
        <div className="w-44">
          <Select label="Category" value={values.category} onChange={(e) => setValues({ ...values, category: e.target.value })}>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
        <Input
          label="Pack Size"
          type="number"
          step="0.01"
          min="0.01"
          value={values.unitValue}
          onChange={(e) => setValues({ ...values, unitValue: e.target.value })}
        />
        <Select label="Unit" value={values.unit} onChange={(e) => setValues({ ...values, unit: e.target.value })}>
          {unitOptions.map((u) => (
            <option key={u.unitId} value={u.symbol}>
              {u.label} ({u.symbol})
            </option>
          ))}
        </Select>
        <Input label="Retail (₹)" type="number" value={values.priceInr} onChange={(e) => setValues({ ...values, priceInr: e.target.value })} />
        <Input label="Wholesale (₹)" type="number" value={values.wholesaleInr} onChange={(e) => setValues({ ...values, wholesaleInr: e.target.value })} />
        <Input label="Available Qty" type="number" value={values.qty} onChange={(e) => setValues({ ...values, qty: e.target.value })} />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-[#E2E6E1] bg-[#F7F8F6] p-2.5">
        <Input label="Length" type="number" step="0.1" min="0" value={values.dimLength} onChange={(e) => setValues({ ...values, dimLength: e.target.value })} />
        <Input label="Width" type="number" step="0.1" min="0" value={values.dimWidth} onChange={(e) => setValues({ ...values, dimWidth: e.target.value })} />
        <Input label="Height" type="number" step="0.1" min="0" value={values.dimHeight} onChange={(e) => setValues({ ...values, dimHeight: e.target.value })} />
        <Select label="Dim Unit" value={values.dimUnit} onChange={(e) => setValues({ ...values, dimUnit: e.target.value })}>
          {unitOptions
            .filter((u) => u.unitType === "length")
            .map((u) => (
              <option key={u.unitId} value={u.symbol}>
                {u.label}
              </option>
            ))}
        </Select>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-[#141A16]">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={values.isPerishable} onChange={(e) => setValues({ ...values, isPerishable: e.target.checked })} />
          Perishable
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={values.needsRefrigeration} onChange={(e) => setValues({ ...values, needsRefrigeration: e.target.checked })} />
          Needs Refrigeration
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={values.isFragile} onChange={(e) => setValues({ ...values, isFragile: e.target.checked })} />
          Fragile
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={values.needsServedHot} onChange={(e) => setValues({ ...values, needsServedHot: e.target.checked })} />
          Needs Served Hot
        </label>
      </div>
    </div>
  );
}

export function UnifiedInventoryCard({
  sku,
  supplierId,
  categories,
  unitOptions,
  onSaveEdit,
  onError,
}: {
  sku: ApiSku;
  supplierId: string;
  categories: string[];
  unitOptions: UnitOption[];
  onSaveEdit: (skuId: string, values: InventoryFormValues) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const raw = sku as unknown as Record<string, unknown>;
  const dims = (raw.dimensions as Record<string, unknown> | undefined) || {};
  const imageUrl = String(raw.imageUrl || raw.image_url || "");
  const resolved = resolveImageUrl(imageUrl);
  const formId = `inv-edit-${sku.skuId}`;

  const cardRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const originRectRef = useRef<DOMRect | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [values, setValues] = useState<InventoryFormValues>({
    skuId: sku.skuId,
    name: sku.name,
    category: sku.category || "Grains & Pulses",
    unit: String(sku.unit || "kg").split(" ").pop() || "kg",
    unitValue: String(raw.unitValue ?? "1"),
    dimLength: dims.length != null ? String(dims.length) : "",
    dimWidth: dims.width != null ? String(dims.width) : "",
    dimHeight: dims.height != null ? String(dims.height) : "",
    dimUnit: String(dims.unit || "cm"),
    priceInr: String(sku.priceInr),
    wholesaleInr: String(sku.wholesaleInr),
    qty: String(sku.availableQty),
    imageUrl,
    isPerishable: Boolean(raw.isPerishable),
    needsRefrigeration: Boolean(raw.needsRefrigeration),
    isFragile: Boolean(raw.isFragile),
    needsServedHot: Boolean(raw.needsServedHot),
  });

  function openEditPopup() {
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
    if (!values.name.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveEdit(sku.skuId, values);
      await closeEditPopup();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save inventory item changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div ref={cardRef}>
        <Card padding="p-3.5" className="space-y-2.5 transition-colors hover:border-[#0A7B71]/50">
          <div
            className="flex items-start justify-between gap-2.5 cursor-pointer"
            onClick={openEditPopup}
            title="Click to edit item"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-[#E2E6E1] bg-[#F7F8F6] flex items-center justify-center">
                {resolved ? (
                  <img src={resolved} alt={sku.name} className="h-full w-full object-cover" />
                ) : (
                  <Package size={18} className="text-[#94A39B]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#141A16] truncate">{sku.name}</div>
                <div className="text-[11px] text-[#526058] truncate">
                  {sku.category} &middot; {sku.unit} &middot; <span className="font-mono">{sku.skuId}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="secondary" onClick={openEditPopup}>
                <PencilSimple size={14} />
                Edit
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#E2E6E1] bg-[#F7F8F6] px-2.5 py-1.5 text-xs">
              <div>
                <div className="text-[10px] text-[#526058]">Retail</div>
                <div className="font-bold text-[#141A16] tabular-nums">{formatMoney(sku.priceInr)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#526058]">Wholesale</div>
                <div className="font-bold text-[#10182C] tabular-nums">{formatMoney(sku.wholesaleInr)}</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-[#526058]">Stock</div>
                <div className="font-bold text-[#0A7B71] tabular-nums">{sku.availableQty}</div>
              </div>
            </div>
            {(dims.length != null ||
              Boolean(raw.isPerishable) ||
              Boolean(raw.needsRefrigeration) ||
              Boolean(raw.isFragile) ||
              Boolean(raw.needsServedHot)) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#526058]">
                {dims.length != null && dims.width != null && dims.height != null && (
                  <Badge tone="neutral">
                    {String(dims.length)}&times;{String(dims.width)}&times;{String(dims.height)} {String(dims.unit || "cm")}
                  </Badge>
                )}
                {Boolean(raw.isPerishable) && <Badge tone="warning">Perishable</Badge>}
                {Boolean(raw.needsRefrigeration) && <Badge tone="info">Refrigerated</Badge>}
                {Boolean(raw.isFragile) && <Badge tone="danger">Fragile</Badge>}
                {Boolean(raw.needsServedHot) && <Badge tone="warning">Serve Hot</Badge>}
              </div>
            )}
          </div>
        </Card>
      </div>

      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => void closeEditPopup()}
        >
          <div
            ref={popupRef}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E6E1] bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#141A16]">Edit Inventory Item</h3>
                <p className="text-xs text-[#526058] font-mono">{sku.skuId}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" size="sm" variant="secondary" onClick={() => void closeEditPopup()}>
                  Cancel
                </Button>
                <Button type="submit" form={formId} size="sm" loading={saving} disabled={!values.name.trim()}>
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

            <form id={formId} onSubmit={handleSubmit}>
              <InventoryFormFields
                supplierId={supplierId}
                productId={sku.skuId}
                values={values}
                setValues={setValues}
                categories={categories}
                unitOptions={unitOptions}
                onImageError={onError}
              />
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export function InventoryCreatorCard({
  supplierId,
  categories,
  unitOptions,
  creating,
  onCreate,
  onCancel,
  onError,
}: {
  supplierId: string;
  categories: string[];
  unitOptions: UnitOption[];
  creating: boolean;
  onCreate: (values: InventoryFormValues) => Promise<void>;
  onCancel: () => void;
  onError: (msg: string) => void;
}) {
  const [draftId] = useState(() => `sku_${Date.now()}`);
  const [values, setValues] = useState<InventoryFormValues>({
    skuId: draftId,
    name: "",
    category: categories[0] || "Grains & Pulses",
    unit: unitOptions[0]?.symbol || "kg",
    unitValue: "1",
    dimLength: "",
    dimWidth: "",
    dimHeight: "",
    dimUnit: "cm",
    priceInr: "480",
    wholesaleInr: "440",
    qty: "30",
    imageUrl: "",
    isPerishable: false,
    needsRefrigeration: false,
    isFragile: false,
    needsServedHot: false,
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!values.name.trim()) return;
    await onCreate(values);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <InventoryFormFields
        supplierId={supplierId}
        productId={draftId}
        values={values}
        setValues={setValues}
        categories={categories}
        unitOptions={unitOptions}
        onImageError={onError}
      />
      <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={creating} disabled={!values.name.trim()}>
          <Plus size={16} />
          Add Inventory SKU
        </Button>
      </div>
    </form>
  );
}
