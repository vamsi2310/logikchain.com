import { useEffect, type ReactNode } from "react";
import { ClipboardText, Package, X } from "@phosphor-icons/react";
import { Badge, Button } from "@/ui/primitives";
import { formatMoney } from "@/format";

export interface PamphletPreviewItem {
  skuId: string;
  name: string;
  unit?: string;
  imageUrl?: string;
  allocatedQty: number;
  orderedQty?: number;
  unitPriceInr: number;
  mrpInr?: number;
}

interface PamphletPreviewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  statusLabel?: string;
  statusTone?: "accent" | "info" | "neutral" | "warning" | "danger";
  layout?: "list" | "grid";
  items: PamphletPreviewItem[];
  renderItemAction?: (item: PamphletPreviewItem, remainingQty: number) => ReactNode;
  footer?: ReactNode;
}

/**
 * Unified Pamphlet popup view shared identically across Supplier (Preview),
 * Merchant (Gigs), Driver, and Buyer. Computes dynamic remaining stock from
 * live order quantities.
 */
export function PamphletPreviewModal({
  open,
  onClose,
  title,
  subtitle,
  statusLabel,
  statusTone = "accent",
  layout = "list",
  items,
  renderItemAction,
  footer,
}: PamphletPreviewModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const totals = items.reduce(
    (acc, item) => {
      const allocated = Math.max(0, Number(item.allocatedQty || 0));
      const ordered = Math.max(0, Number(item.orderedQty || 0));
      const remaining = Math.max(0, allocated - ordered);
      const price = Math.max(0, Number(item.unitPriceInr || 0));
      acc.allocatedQty += allocated;
      acc.orderedQty += ordered;
      acc.remainingQty += remaining;
      acc.remainingValue += remaining * price;
      acc.allocatedValue += allocated * price;
      return acc;
    },
    { allocatedQty: 0, orderedQty: 0, remainingQty: 0, remainingValue: 0, allocatedValue: 0 },
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E6E1] bg-white p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardText size={18} className="text-[#0A7B71] shrink-0" />
              <h3 className="text-base font-bold text-[#141A16] truncate">{title}</h3>
              {statusLabel && <Badge tone={statusTone}>{statusLabel}</Badge>}
            </div>
            {subtitle && <p className="text-xs text-[#526058]">{subtitle}</p>}
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-[44px] min-w-[44px] shrink-0"
            aria-label="Close pamphlet"
            onClick={onClose}
          >
            <X size={16} />
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-3 text-xs tabular-nums">
          <div>
            <div className="text-[#526058]">Allocated</div>
            <div className="font-bold text-[#141A16]">{totals.allocatedQty} units</div>
          </div>
          <div>
            <div className="text-[#526058]">Ordered</div>
            <div className="font-bold text-[#D85604]">{totals.orderedQty} units</div>
          </div>
          <div>
            <div className="text-[#526058]">Available</div>
            <div className="font-bold text-[#0A7B71]">{totals.remainingQty} units</div>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-6 text-center text-xs text-[#526058]">
            No items are listed on this Pamphlet yet.
          </div>
        ) : layout === "grid" ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {items.map((item) => {
              const allocated = Math.max(0, Number(item.allocatedQty || 0));
              const ordered = Math.max(0, Number(item.orderedQty || 0));
              const remaining = Math.max(0, allocated - ordered);
              const price = Math.max(0, Number(item.unitPriceInr || 0));
              return (
                <div
                  key={item.skuId}
                  className="flex flex-col overflow-hidden rounded-xl border border-[#E2E6E1] bg-white"
                >
                  <div className="relative aspect-[4/3] w-full bg-[#F7F8F6] flex items-center justify-center overflow-hidden">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Package size={32} className="text-[#94A39B]" />
                    )}
                    <div className="absolute left-2 top-2">
                      <Badge tone={remaining > 0 ? "accent" : "danger"}>
                        {remaining > 0 ? `${remaining} left` : "Sold out"}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-2.5 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-bold text-[#141A16] line-clamp-2 leading-snug">{item.name}</div>
                      <div className="text-[11px] text-[#526058] tabular-nums">
                        {ordered}/{allocated} ordered
                      </div>
                    </div>
                    <div className="mt-auto flex flex-col gap-2 pt-1">
                      <div className="tabular-nums">
                        <span className="font-bold text-[#141A16]">
                          {formatMoney(price)}
                          {item.unit ? ` / ${item.unit}` : ""}
                        </span>
                        {item.mrpInr && item.mrpInr > price ? (
                          <span className="ml-1.5 text-[11px] line-through text-[#6E7C74]">
                            {formatMoney(item.mrpInr)}
                          </span>
                        ) : null}
                      </div>
                      {renderItemAction && (
                        <div className="flex items-center justify-end">
                          {renderItemAction(item, remaining)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-[#E2E6E1] rounded-xl border border-[#E2E6E1]">
            {items.map((item) => {
              const allocated = Math.max(0, Number(item.allocatedQty || 0));
              const ordered = Math.max(0, Number(item.orderedQty || 0));
              const remaining = Math.max(0, allocated - ordered);
              const price = Math.max(0, Number(item.unitPriceInr || 0));
              return (
                <div
                  key={item.skuId}
                  className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-[#141A16]">
                      <Package size={14} className="text-[#0A7B71] shrink-0" />
                      <span className="truncate">{item.name}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      <Badge tone={remaining > 0 ? "accent" : "danger"}>
                        {remaining > 0 ? `${remaining} left` : "Sold out"}
                      </Badge>
                      <span className="text-[#526058]">
                        ({ordered}/{allocated} ordered)
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2.5 tabular-nums ml-auto">
                    <div className="text-right">
                      <span className="font-bold text-[#141A16]">
                        {formatMoney(price)}
                        {item.unit ? ` / ${item.unit}` : ""}
                      </span>
                      {item.mrpInr && item.mrpInr > price ? (
                        <span className="ml-1.5 line-through text-[#6E7C74]">{formatMoney(item.mrpInr)}</span>
                      ) : null}
                    </div>
                    {renderItemAction && renderItemAction(item, remaining)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
          {footer}
          <Button type="button" variant="secondary" className="min-h-[44px]" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
