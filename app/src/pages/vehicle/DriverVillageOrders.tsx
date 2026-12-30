import { useMemo, useState } from "react";
import { CheckSquare, Package, Storefront, WarningCircle, XCircle } from "@phosphor-icons/react";
import { formatMoney } from "@/format";
import { rustApi } from "@/api/microservices";
import { formatAppError } from "@/api/errors";
import { useToast } from "@/state/toast";
import type { CollectionStatus, DriverOrder, UndeliveredReasonCode } from "@/types/driver";
import { Badge, Button, Card } from "@/ui/primitives";

const UNDELIVERED_REASONS: Array<{ code: UndeliveredReasonCode; label: string }> = [
  { code: "shop_closed", label: "Shop closed" },
  { code: "recipient_unavailable", label: "Recipient unavailable" },
  { code: "order_refused", label: "Order refused" },
  { code: "damaged_item", label: "Damaged item" },
  { code: "address_issue", label: "Address issue" },
  { code: "other", label: "Other" },
];

interface DriverVillageOrdersProps {
  gigId: string;
  villageId: string;
  villageName: string;
  orders: DriverOrder[];
  isOnline: boolean;
  canSubmit: boolean;
  onSubmitted: (submittedOrderIds: string[]) => void;
  onDispositioned?: (orderIds: string[], reasonCode: UndeliveredReasonCode, reasonText?: string) => void;
}

export function DriverVillageOrders({
  gigId,
  villageId,
  villageName,
  orders,
  isOnline,
  canSubmit,
  onSubmitted,
  onDispositioned,
}: DriverVillageOrdersProps) {
  const { push } = useToast();
  const [selectedByMerchant, setSelectedByMerchant] = useState<Record<string, string[]>>({});
  const [submittingMerchant, setSubmittingMerchant] = useState<string | null>(null);
  const [collectionDraftByMerchant, setCollectionDraftByMerchant] = useState<
    Record<string, { status: CollectionStatus; amount: string; note: string }>
  >({});
  const [failPanelMerchant, setFailPanelMerchant] = useState<string | null>(null);
  const [failReasonCode, setFailReasonCode] = useState<UndeliveredReasonCode>("shop_closed");
  const [failReasonText, setFailReasonText] = useState<string>("");

  const villageOrders = useMemo(
    () => orders.filter((o) => o.villageId === villageId),
    [orders, villageId],
  );

  const merchantGroups = useMemo(() => {
    const map = new Map<string, { merchantId: string; merchantName: string; orders: DriverOrder[] }>();
    for (const o of villageOrders) {
      const existing = map.get(o.merchantId);
      if (existing) {
        existing.orders.push(o);
      } else {
        map.set(o.merchantId, {
          merchantId: o.merchantId,
          merchantName: o.merchantName || o.merchantId,
          orders: [o],
        });
      }
    }
    return Array.from(map.values());
  }, [villageOrders]);

  function toggleOrder(merchantId: string, orderId: string) {
    setSelectedByMerchant((prev) => {
      const curr = prev[merchantId] || [];
      const next = curr.includes(orderId) ? curr.filter((id) => id !== orderId) : [...curr, orderId];
      return { ...prev, [merchantId]: next };
    });
  }

  function getSelectedAmountDue(groupOrders: DriverOrder[], selectedIds: string[]): number {
    return groupOrders
      .filter((o) => selectedIds.includes(o.id))
      .reduce((sum, o) => sum + Number(o.collectionAmount || 0), 0);
  }

  async function handleSubmitMerchant(merchantId: string, groupOrders: DriverOrder[]) {
    if (!isOnline) {
      push("An active internet connection is required to submit deliveries.", "error");
      return;
    }
    const orderIds = selectedByMerchant[merchantId] || [];
    if (orderIds.length === 0) {
      push("Select at least one delivered order to submit.", "error");
      return;
    }
    const amountDue = getSelectedAmountDue(groupOrders, orderIds);
    const draft = collectionDraftByMerchant[merchantId];
    const collectionStatus: CollectionStatus =
      amountDue === 0 ? "not_applicable" : draft?.status || "collected_full";
    let collectedAmount = 0;
    if (amountDue === 0 || collectionStatus === "deferred") {
      collectedAmount = 0;
    } else if (collectionStatus === "collected_full") {
      collectedAmount = amountDue;
    } else {
      const rawAmount = String(draft?.amount ?? "").trim();
      const parsedAmount = rawAmount === "" ? NaN : Number(rawAmount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > amountDue) {
        push(
          `Collected amount must be a valid number between ₹0 and ${formatMoney(amountDue)}.`,
          "error",
        );
        return;
      }
      collectedAmount = parsedAmount;
    }
    const collectionNote =
      collectionStatus === "partial" || collectionStatus === "deferred"
        ? (draft?.note || "").trim() || null
        : null;

    setSubmittingMerchant(merchantId);
    try {
      await rustApi.createDeliverySubmission(gigId, {
        villageId,
        merchantId,
        orderIds,
        collectionStatus,
        collectedAmount,
        collectionNote,
        idempotencyKey: crypto.randomUUID(),
      });
      setSelectedByMerchant((prev) => ({ ...prev, [merchantId]: [] }));
      setCollectionDraftByMerchant((prev) => {
        const next = { ...prev };
        delete next[merchantId];
        return next;
      });
      onSubmitted(orderIds);
      push(`Submitted ${orderIds.length} delivered order(s) for merchant acknowledgement.`, "success");
    } catch (err) {
      push(formatAppError(err, "Submit delivery").message, "error");
    } finally {
      setSubmittingMerchant(null);
    }
  }

  async function handleMarkUndelivered(merchantId: string) {
    if (!isOnline) {
      push("An active internet connection is required to update order status.", "error");
      return;
    }
    const orderIds = selectedByMerchant[merchantId] || [];
    if (orderIds.length === 0) {
      push("Select at least one undelivered order first.", "error");
      return;
    }
    const trimmedCustom = failReasonText.trim();
    if (failReasonCode === "other" && !trimmedCustom) {
      push("Please enter a custom reason when selecting Other.", "error");
      return;
    }
    setSubmittingMerchant(merchantId);
    try {
      await rustApi.submitOrderDisposition(gigId, {
        villageId,
        merchantId,
        orderIds,
        status: "failed_undelivered",
        reasonCode: failReasonCode,
        reasonText: failReasonCode === "other" ? trimmedCustom : undefined,
        idempotencyKey: crypto.randomUUID(),
      });
      setSelectedByMerchant((prev) => ({ ...prev, [merchantId]: [] }));
      setFailPanelMerchant(null);
      setFailReasonText("");
      onDispositioned?.(orderIds, failReasonCode, failReasonCode === "other" ? trimmedCustom : undefined);
      push(`Marked ${orderIds.length} order(s) as Failed/Undelivered.`, "info");
    } catch (err) {
      push(formatAppError(err, "Mark undelivered").message, "error");
    } finally {
      setSubmittingMerchant(null);
    }
  }

  if (villageOrders.length === 0) {
    return (
      <Card className="p-4 text-sm text-[#526058]">
        No orders scheduled for {villageName}.
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {merchantGroups.map((group) => {
        const pendingInGroup = group.orders.filter((o) => o.deliveryStatus === "pending");
        const selected = selectedByMerchant[group.merchantId] || [];
        const amountDue = getSelectedAmountDue(group.orders, selected);
        const draft = collectionDraftByMerchant[group.merchantId] || {
          status: "collected_full" as CollectionStatus,
          amount: String(amountDue),
          note: "",
        };
        const showFailPanel = failPanelMerchant === group.merchantId;

        return (
          <Card key={group.merchantId} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Storefront size={18} className="text-[#1E6F4E]" />
                <h3 className="text-sm font-bold text-[#1D2B24]">{group.merchantName}</h3>
                <Badge tone={pendingInGroup.length > 0 ? "warning" : "accent"}>
                  {pendingInGroup.length} pending / {group.orders.length} total
                </Badge>
              </div>
              {canSubmit && pendingInGroup.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!isOnline || selected.length === 0 || submittingMerchant === group.merchantId}
                    onClick={() => setFailPanelMerchant(showFailPanel ? null : group.merchantId)}
                  >
                    <XCircle size={15} />
                    Failed / Undelivered
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline || selected.length === 0 || submittingMerchant === group.merchantId}
                    onClick={() => void handleSubmitMerchant(group.merchantId, group.orders)}
                  >
                    <CheckSquare size={15} />
                    {submittingMerchant === group.merchantId
                      ? "Submitting..."
                      : `Submit Delivered (${selected.length})`}
                  </Button>
                </div>
              )}
            </div>

            {/* COD / Collection Confirmation (when selected orders have amount due) */}
            {canSubmit && selected.length > 0 && amountDue > 0 && !showFailPanel && (
              <div className="rounded-lg border border-[#D4E2DA] bg-[#F4FAF7] p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#1D2B24]">
                    Collection Due: <span className="tabular-nums">{formatMoney(amountDue)}</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(["collected_full", "partial", "deferred"] as CollectionStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          setCollectionDraftByMerchant((prev) => ({
                            ...prev,
                            [group.merchantId]: {
                              status: st,
                              amount: st === "collected_full" ? String(amountDue) : st === "deferred" ? "0" : draft.amount,
                              note: draft.note,
                            },
                          }))
                        }
                        className={`min-h-[44px] rounded-md px-3 py-2 text-xs font-semibold border ${
                          draft.status === st
                            ? "bg-[#1E6F4E] text-white border-[#1E6F4E]"
                            : "bg-white text-[#1D2B24] border-[#C9D8D0]"
                        }`}
                      >
                        {st === "collected_full" ? "Collected Full" : st === "partial" ? "Partial" : "Deferred"}
                      </button>
                    ))}
                  </div>
                </div>
                {draft.status === "partial" && (
                  <input
                    type="number"
                    min={0}
                    max={amountDue}
                    step="0.01"
                    placeholder={`Collected amount (₹0 – ₹${amountDue})`}
                    value={draft.amount}
                    onChange={(e) =>
                      setCollectionDraftByMerchant((prev) => ({
                        ...prev,
                        [group.merchantId]: { ...draft, amount: e.target.value },
                      }))
                    }
                    className="min-h-[44px] w-full sm:w-56 rounded-md border border-[#C9D8D0] bg-white px-3 py-2 text-xs"
                  />
                )}
                {(draft.status === "partial" || draft.status === "deferred") && (
                  <input
                    type="text"
                    placeholder="Collection note (optional)"
                    value={draft.note}
                    onChange={(e) =>
                      setCollectionDraftByMerchant((prev) => ({
                        ...prev,
                        [group.merchantId]: { ...draft, note: e.target.value },
                      }))
                    }
                    className="min-h-[44px] w-full rounded-md border border-[#C9D8D0] bg-white px-3 py-2 text-xs"
                  />
                )}
              </div>
            )}

            {/* Failed / Undelivered Reason Picker */}
            {canSubmit && showFailPanel && selected.length > 0 && (
              <div className="rounded-lg border border-[#F4C7C3] bg-[#FDF2F2] p-3 space-y-2.5 text-xs">
                <div className="font-semibold text-[#B3261E]">
                  Mark {selected.length} selected order(s) as Failed / Undelivered — Select reason:
                </div>
                <div role="group" aria-label="Undelivered reason" className="flex flex-wrap gap-2">
                  {UNDELIVERED_REASONS.map((r) => (
                    <button
                      key={r.code}
                      type="button"
                      aria-pressed={failReasonCode === r.code}
                      onClick={() => setFailReasonCode(r.code)}
                      className={`min-h-[44px] rounded-md px-3 py-2 text-xs font-semibold border ${
                        failReasonCode === r.code
                          ? "bg-[#B3261E] text-white border-[#B3261E]"
                          : "bg-white text-[#1D2B24] border-[#E0B8B4]"
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                {failReasonCode === "other" && (
                  <input
                    type="text"
                    placeholder="Enter custom reason..."
                    value={failReasonText}
                    onChange={(e) => setFailReasonText(e.target.value)}
                    className="min-h-[44px] w-full rounded-md border border-[#E0B8B4] bg-white px-3 py-2 text-xs text-[#1D2B24]"
                  />
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline || submittingMerchant === group.merchantId}
                    onClick={() => void handleMarkUndelivered(group.merchantId)}
                  >
                    Confirm Undelivered
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setFailPanelMerchant(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {!isOnline && pendingInGroup.length > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-[#FFF6EE] px-3 py-2 text-xs text-[#D85604]">
                <WarningCircle size={14} />
                <span>Offline: You can view orders, but an active connection is required to submit.</span>
              </div>
            )}

            <div className="divide-y divide-[#E7EDE9]">
              {group.orders.map((order) => {
                const isPending = order.deliveryStatus === "pending";
                const isChecked = selected.includes(order.id);
                // Driver Portal masks disputed status as submitted
                const displayStatus = order.deliveryStatus === "disputed" ? "submitted" : order.deliveryStatus;
                return (
                  <label
                    key={order.id}
                    className="flex items-start justify-between gap-3 py-2.5 text-xs cursor-pointer"
                  >
                    <div className="flex items-start gap-2.5">
                      {canSubmit && isPending && (
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 accent-[#1E6F4E]"
                          checked={isChecked}
                          onChange={() => toggleOrder(group.merchantId, order.id)}
                        />
                      )}
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#1D2B24]">{order.recipientName}</span>
                          <span className="font-mono text-[11px] text-[#526058]">{order.id}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[#526058]">
                          <Package size={13} />
                          <span>
                            {order.items.map((it) => `${it.name} × ${it.quantity} ${it.unit}`).join(", ") || "Items"}
                          </span>
                        </div>
                        {order.deliveryStatus === "failed_undelivered" && (
                          <div className="text-[11px] text-[#B3261E]">
                            Reason: {order.undeliveredReasonCode === "other"
                              ? order.undeliveredReasonText || "Other"
                              : UNDELIVERED_REASONS.find((r) => r.code === order.undeliveredReasonCode)?.label ||
                                order.undeliveredReasonCode}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge
                        tone={
                          displayStatus === "failed_undelivered"
                            ? "danger"
                            : displayStatus === "submitted" || displayStatus === "acknowledged"
                              ? "accent"
                              : "neutral"
                        }
                      >
                        {displayStatus === "failed_undelivered" ? "undelivered" : displayStatus}
                      </Badge>
                      {order.collectionAmount > 0 && (
                        <span className="font-semibold text-[#1D2B24] tabular-nums">
                          COD {formatMoney(order.collectionAmount)}
                        </span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
