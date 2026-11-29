import { formatPaise } from "./format";
import type { Booking, RefundRow, SettleMethod } from "./types";

export const SETTLE_METHODS: readonly { value: SettleMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
];

/** Settle with the method the money came in by, when it is one the API accepts. */
export function defaultSettleMethod(method: string | null | undefined): SettleMethod {
  return SETTLE_METHODS.some((m) => m.value === method) ? (method as SettleMethod) : "cash";
}

/**
 * Payment pill value. The API reports `refunded` as soon as a counter refund is recorded; until the
 * money is actually handed back, say "Refund pending" instead.
 */
export function paymentPillValue(b: Pick<Booking, "payment_status" | "refund_pending_paise">): string {
  return (b.refund_pending_paise ?? 0) > 0 ? "refund_pending" : b.payment_status;
}

const METHOD_LABEL: Record<string, string> = {
  cash: "cash",
  upi: "UPI",
  card: "card",
  bank_transfer: "bank transfer",
  other: "other",
  provider: "online gateway",
};

export function refundMethodLabel(method: string): string {
  return METHOD_LABEL[method] ?? method.replaceAll("_", " ");
}

/** Only counter refunds that are still pending can be marked as handed back. */
export function canSettle(r: Pick<RefundRow, "can_settle">): boolean {
  return r.can_settle === true;
}

export interface RefundTotals {
  processed: number;
  pending: number;
  failed: number;
}

/** Sum refunds by status (paise). `skipIds` excludes refunds that existed before an action. */
export function refundTotals(refunds: readonly RefundRow[], skipIds: ReadonlySet<string> = new Set()): RefundTotals {
  const totals: RefundTotals = { processed: 0, pending: 0, failed: 0 };
  for (const r of refunds) {
    if (skipIds.has(r.id)) continue;
    if (r.status === "processed") totals.processed += r.amount_paise;
    else if (r.status === "pending") totals.pending += r.amount_paise;
    else if (r.status === "failed") totals.failed += r.amount_paise;
  }
  return totals;
}

/**
 * Staff-facing summary of what happened to the money. Counter refunds (cash/UPI/card) are created
 * `pending` until a cashier hands the money back, so never call those "issued".
 */
export function refundSummary(t: RefundTotals): string | undefined {
  const parts: string[] = [];
  if (t.processed) parts.push(`${formatPaise(t.processed)} refunded.`);
  if (t.pending) parts.push(`${formatPaise(t.pending)} refund awaiting cashier settlement.`);
  if (t.failed) parts.push(`${formatPaise(t.failed)} refund failed — check the booking's payments.`);
  return parts.length ? parts.join(" ") : undefined;
}

/**
 * What a player is told after cancelling. `paid_paise` is money kept after pending refunds settle, so the
 * drop in it is the whole refund; the pending part was paid at the counter and is handed back there.
 */
export function customerCancelMessage(
  before: Pick<Booking, "paid_paise" | "refund_pending_paise">,
  after: Pick<Booking, "paid_paise" | "refund_pending_paise">,
): string | undefined {
  const total = Math.max(0, before.paid_paise - after.paid_paise);
  const atDesk = Math.min(total, Math.max(0, (after.refund_pending_paise ?? 0) - (before.refund_pending_paise ?? 0)));
  const online = total - atDesk;
  const parts: string[] = [];
  if (online > 0) parts.push(`Refund of ${formatPaise(online)} is on its way to your original payment method.`);
  if (atDesk > 0) parts.push(`${formatPaise(atDesk)} you paid at the counter is ready to collect from the front desk.`);
  return parts.length ? parts.join(" ") : undefined;
}
