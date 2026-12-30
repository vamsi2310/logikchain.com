import { useCallback, useEffect, useState } from "react";
import { where } from "firebase/firestore";
import { CheckCircle, Package, WarningCircle } from "@phosphor-icons/react";
import { rustApi } from "@/api/microservices";
import { formatAppError } from "@/api/errors";
import { fetchCollectionWithFallback } from "@/data/firestore";
import { useSession } from "@/state/session";
import { useToast } from "@/state/toast";
import type { MerchantDeliverySubmission } from "@/types/driver";
import { Badge, Button, Card, Input } from "@/ui/primitives";

export function MerchantDeliveriesPanel() {
  const { user } = useSession();
  const { push } = useToast();
  const [submissions, setSubmissions] = useState<MerchantDeliverySubmission[]>([]);
  const [disputeTargetId, setDisputeTargetId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadSubmissions = useCallback(async () => {
    if (!user) return;
    const rows = await fetchCollectionWithFallback<MerchantDeliverySubmission>(
      "MerchantDeliverySubmissions",
      [where("merchantId", "==", user.uid)],
      async () => [],
      50,
    ).catch(() => []);
    setSubmissions(rows.filter((r) => r.merchantId === user.uid));
  }, [user]);

  useEffect(() => {
    void loadSubmissions();
  }, [loadSubmissions]);

  async function handleAcknowledge(submissionId: string) {
    setBusyId(submissionId);
    try {
      await rustApi.acknowledgeDeliverySubmission(submissionId, {
        idempotencyKey: crypto.randomUUID(),
      });
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submissionId ? { ...s, status: "acknowledged", acknowledgedAt: new Date().toISOString() } : s,
        ),
      );
      push("Delivery submission acknowledged.", "success");
    } catch (err) {
      push(formatAppError(err, "Acknowledge delivery").message, "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDispute(submissionId: string) {
    if (!disputeReason.trim()) {
      push("Please enter a dispute reason.", "error");
      return;
    }
    setBusyId(submissionId);
    try {
      await rustApi.disputeDeliverySubmission(submissionId, {
        reason: disputeReason.trim(),
        idempotencyKey: crypto.randomUUID(),
      });
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submissionId ? { ...s, status: "disputed", disputeReason: disputeReason.trim() } : s,
        ),
      );
      setDisputeTargetId(null);
      setDisputeReason("");
      push("Dispute submitted. Support and Supplier have been notified.", "info");
    } catch (err) {
      push(formatAppError(err, "Raise dispute").message, "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Package size={18} className="text-[#1E6F4E]" />
          <h3 className="text-sm font-bold text-[#1D2B24]">Driver Delivery Submissions</h3>
        </div>
        <span className="text-xs text-[#526058]">Optional acknowledgement · Dispute notifies Support &amp; Supplier</span>
      </div>

      {submissions.length === 0 ? (
        <p className="text-xs text-[#526058]">No driver delivery submissions awaiting review.</p>
      ) : (
        <div className="divide-y divide-[#E7EDE9]">
          {submissions.map((sub) => (
            <div key={sub.id} className="py-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-[#1D2B24]">{sub.id}</span>
                  <span className="text-[#526058]"> · Gig {sub.gigId} · {sub.orderIds.length} order(s)</span>
                </div>
                <Badge
                  tone={
                    sub.status === "disputed"
                      ? "danger"
                      : sub.status === "acknowledged"
                        ? "accent"
                        : "warning"
                  }
                >
                  {sub.status}
                </Badge>
              </div>
              {sub.disputeReason && (
                <div className="text-[#B3261E]">Dispute reason: {sub.disputeReason}</div>
              )}
              {sub.status === "submitted" && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === sub.id}
                    onClick={() => void handleAcknowledge(sub.id)}
                  >
                    <CheckCircle size={14} />
                    Acknowledge (Optional)
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busyId === sub.id}
                    onClick={() => setDisputeTargetId(disputeTargetId === sub.id ? null : sub.id)}
                  >
                    <WarningCircle size={14} />
                    Dispute
                  </Button>
                </div>
              )}
              {disputeTargetId === sub.id && (
                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <div className="flex-1 min-w-[200px]">
                    <Input
                      label="Dispute reason"
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Missing item / damaged quantity..."
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === sub.id}
                    onClick={() => void handleDispute(sub.id)}
                  >
                    Submit Dispute
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
