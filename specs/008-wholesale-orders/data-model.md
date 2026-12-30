# Data Model: Wholesale Orders & Delivery Disputes (`008-wholesale-orders`)

## `MerchantOrders/{merchantOrderId}` (`orders-service` → Firestore)
- `id: string` *(PK, `mwo_<uuid>`)*
- `gigId: string`, `pamphletId?: string`, `supplierId: string`, `merchantId: string`, `villageId?: string`
- `items: Array<{ productId: string; name: string; unit: string; quantity: number; unitPrice: number; lineTotal: number }>`
- `totalAmount: number` *(target: server-calculated from `005` catalog + GST)*
- `paymentMethod: "credit" | "cod" | "online"` *(default `"cod"`)*
- `paymentStatus: "pending" | "pending_payment" | "credit_debited" | "paid"`
- `status: "placed" | "edited" | "pending_dispatch" | "delivered" | "cancelled"` *(currently backend sets only `placed | edited`; `delivered`/`cancelled`/`pending_dispatch` target)*
- `returnedQtyByProduct: Record<string, number>` *(target: cumulative reductions across edits)*
- `wholesaleOrderCutoffAt?: Timestamp`
- `idempotencyKey?: string` *(UNIQUE; target: replay cached order on duplicate)*
- `createdAt: Timestamp`, `updatedAt: Timestamp`, `deliveredAt?: Timestamp`

## Related Shared Collection
- **`MerchantDeliverySubmissions/{submissionId}`**: Owned structurally with `009-retail-orders`; wholesale dispute privacy strictly masks `disputed` status and `disputeReason` from `vehicle` role.

## Security Rules Target (`firestore.rules`)
- `MerchantOrders`: read allowed for `support`, owning `merchantId`, `supplierId`, or assigned `vehicleId`; `allow write: if false;` (backend-only via `/v1`).
- `MerchantOrders/{id}/private/{doc}`: read allowed for `support` or owning `merchantId` only.
