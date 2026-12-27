import { useCallback, useEffect, useState } from "react";
import { CheckCircle, CurrencyInr, Key, Package, PaperPlaneTilt } from "@phosphor-icons/react";
import { Badge, Button, Card, ErrorBanner, Input } from "@/ui/primitives";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import type { MerchantRetailOrder } from "@/types/merchant";

export function MerchantRetailOrdersPanel() {
  const { push } = useToast();
  const [orders, setOrders] = useState<MerchantRetailOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [otpByOrder, setOtpByOrder] = useState<Record<string, string>>({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const res = await rustApi.listMerchantRetailOrders();
      const rows = (res.orders || []) as unknown as MerchantRetailOrder[];
      setOrders(rows);
    } catch {
      // Fallback safely when offline/emulated
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const selectedOrder = orders.find((o) => o.id === selectedOrderId) || null;

  async function handleCollectCash(order: MerchantRetailOrder) {
    setBusyOrderId(order.id);
    setBannerError(null);
    try {
      await rustApi.collectRetailOrderCash(order.id, {
        idempotencyKey: crypto.randomUUID(),
        collectedAmount: order.totalAmount,
      });
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, paymentStatus: "paid" } : o)));
      push(`Cash ${formatMoney(order.totalAmount)} collected and recorded on supplier settlement ledger.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Collect cash");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleResendOtp(orderId: string, channel: "sms" | "whatsapp") {
    setBusyOrderId(orderId);
    try {
      await rustApi.resendRetailOrderOtp(orderId, {
        idempotencyKey: crypto.randomUUID(),
        channel,
      });
      push(`Pickup OTP resent to buyer via ${channel.toUpperCase()}.`, "info");
    } catch (err) {
      push(formatAppError(err, "Resend OTP").message, "error");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleCompletePickup(order: MerchantRetailOrder) {
    const otp = (otpByOrder[order.id] || "").trim();
    if (!otp) {
      push("Enter the buyer's order OTP before completing pickup.", "error");
      return;
    }
    if (order.paymentStatus === "unpaid") {
      push("Collect cash for this unpaid order before completing pickup.", "error");
      return;
    }
    setBusyOrderId(order.id);
    setBannerError(null);
    try {
      await rustApi.completeRetailOrderPickup(order.id, {
        idempotencyKey: crypto.randomUUID(),
        otp,
      });
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, pickupStatus: "completed", completedAt: new Date().toISOString() } : o)),
      );
      push(`Retail pickup ${order.id} completed and supplier notified.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Complete pickup");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setBusyOrderId(null);
    }
  }

  return (
    <div className="space-y-4">
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Shop Pickup Retail Orders</h2>
            <p className="text-xs text-[#526058]">
              Inspect items, collect cash for unpaid orders, and verify the buyer&apos;s order OTP before completing pickup.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void loadOrders()}>
            Refresh
          </Button>
        </div>

        {orders.length === 0 ? (
          <p className="text-xs text-[#526058] py-4">No shop-pickup retail orders assigned yet.</p>
        ) : (
          <div className="divide-y divide-[#E2E6E1]">
            {orders.map((order) => (
              <div key={order.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#141A16] tabular-nums">{order.id}</span>
                    <Badge tone={order.paymentStatus === "paid" ? "accent" : "danger"}>
                      {order.paymentStatus === "paid" ? "Paid" : "Unpaid"}
                    </Badge>
                    <Badge tone={order.pickupStatus === "completed" ? "accent" : "info"}>
                      {order.pickupStatus.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  <div className="text-xs text-[#526058] mt-0.5">
                    {order.items?.length || 0} items &middot; Total {formatMoney(order.totalAmount)} &middot; Shop status:{" "}
                    {order.deliveryToShopStatus.replace(/_/g, " ")}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedOrderId(selectedOrderId === order.id ? null : order.id)}
                  >
                    <Package size={14} />
                    {selectedOrderId === order.id ? "Hide Items" : "View Items"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {selectedOrder && (
        <Card className="space-y-4 border-[#0A7B71]/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#141A16]">Retail Order {selectedOrder.id} — Items &amp; Handover</h3>
              <p className="text-xs text-[#526058]">
                Payment Status: <strong>{selectedOrder.paymentStatus.toUpperCase()}</strong> &middot; Total:{" "}
                <strong>{formatMoney(selectedOrder.totalAmount)}</strong>
              </p>
            </div>
            <Badge tone={selectedOrder.pickupStatus === "completed" ? "accent" : "info"}>
              {selectedOrder.pickupStatus.replace(/_/g, " ")}
            </Badge>
          </div>

          <div className="rounded-lg border border-[#E2E6E1] divide-y divide-[#E2E6E1] bg-[#F7F8F6]">
            {(selectedOrder.items || []).map((it, idx) => (
              <div key={`${it.productId}-${idx}`} className="px-3 py-2 flex items-center justify-between text-xs">
                <span className="font-medium text-[#141A16]">
                  {it.name} &times; {it.quantity}
                </span>
                <span className="tabular-nums font-semibold text-[#141A16]">
                  {formatMoney(it.lineTotal ?? it.quantity * it.unitPrice)}
                </span>
              </div>
            ))}
          </div>

          {selectedOrder.pickupStatus !== "completed" && (
            <div className="space-y-3 pt-2 border-t border-[#E2E6E1]">
              {selectedOrder.paymentStatus === "unpaid" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] p-3">
                  <div className="text-xs text-[#991B1B] font-medium">
                    Unpaid order — collect {formatMoney(selectedOrder.totalAmount)} cash from buyer before handover.
                  </div>
                  <Button
                    size="sm"
                    disabled={busyOrderId === selectedOrder.id}
                    onClick={() => void handleCollectCash(selectedOrder)}
                  >
                    <CurrencyInr size={14} />
                    Collect Cash ({formatMoney(selectedOrder.totalAmount)})
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-2">
                <div className="w-48">
                  <Input
                    label="Buyer Order OTP"
                    placeholder="Enter 6-digit OTP"
                    maxLength={6}
                    value={otpByOrder[selectedOrder.id] || ""}
                    onChange={(e) => setOtpByOrder((p) => ({ ...p, [selectedOrder.id]: e.target.value }))}
                  />
                </div>
                <Button
                  size="sm"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => void handleCompletePickup(selectedOrder)}
                >
                  <CheckCircle size={14} />
                  Verify OTP &amp; Complete Pickup
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => void handleResendOtp(selectedOrder.id, "sms")}
                >
                  <PaperPlaneTilt size={14} />
                  Resend SMS OTP
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => void handleResendOtp(selectedOrder.id, "whatsapp")}
                >
                  <Key size={14} />
                  Resend WhatsApp OTP
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
