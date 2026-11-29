import { describe, expect, it } from "vitest";
import { canSettle, customerCancelMessage, defaultSettleMethod, paymentPillValue, refundSummary, refundTotals } from "../lib/refunds";
import type { RefundRow } from "../lib/types";

const row = (id: string, amount_paise: number, status: string): RefundRow => ({
  id,
  amount_paise,
  status,
  reason: null,
  created_at: "2026-11-29T10:00:00+05:30",
});

describe("refundTotals", () => {
  it("sums by status", () => {
    const t = refundTotals([row("a", 30_000, "processed"), row("b", 20_000, "pending"), row("c", 5_000, "failed"), row("d", 1_000, "pending")]);
    expect(t).toEqual({ processed: 30_000, pending: 21_000, failed: 5_000 });
  });

  it("skips refunds that existed before the action", () => {
    const t = refundTotals([row("old", 10_000, "processed"), row("new", 40_000, "pending")], new Set(["old"]));
    expect(t).toEqual({ processed: 0, pending: 40_000, failed: 0 });
  });
});

describe("refundSummary", () => {
  it("never calls a pending counter refund 'issued'", () => {
    const text = refundSummary({ processed: 0, pending: 50_000, failed: 0 });
    expect(text).toMatch(/awaiting cashier settlement/);
    expect(text).not.toMatch(/issued|refunded\./);
  });

  it("reports processed and pending separately", () => {
    const text = refundSummary({ processed: 20_000, pending: 10_000, failed: 0 }) ?? "";
    expect(text).toMatch(/₹200 refunded\./);
    expect(text).toMatch(/₹100 refund awaiting/);
  });

  it("is empty when nothing was refunded", () => {
    expect(refundSummary({ processed: 0, pending: 0, failed: 0 })).toBeUndefined();
  });
});

describe("customerCancelMessage", () => {
  it("reports an online refund from the drop in money kept", () => {
    const text = customerCancelMessage({ paid_paise: 60_000, refund_pending_paise: 0 }, { paid_paise: 0, refund_pending_paise: 0 });
    expect(text).toBe("Refund of ₹600 is on its way to your original payment method.");
  });

  it("sends counter refunds to the front desk", () => {
    const text = customerCancelMessage({ paid_paise: 60_000, refund_pending_paise: 0 }, { paid_paise: 30_000, refund_pending_paise: 30_000 });
    expect(text).toBe("₹300 you paid at the counter is ready to collect from the front desk.");
  });

  it("says nothing when no money moved", () => {
    expect(customerCancelMessage({ paid_paise: 0, refund_pending_paise: 0 }, { paid_paise: 0, refund_pending_paise: 0 })).toBeUndefined();
  });
});

describe("settle helpers", () => {
  it("defaults to the original method when the API accepts it", () => {
    expect(defaultSettleMethod("upi")).toBe("upi");
    expect(defaultSettleMethod("mock")).toBe("cash");
    expect(defaultSettleMethod(null)).toBe("cash");
  });

  it("only trusts the server's can_settle flag", () => {
    expect(canSettle({ can_settle: true })).toBe(true);
    expect(canSettle({ can_settle: false })).toBe(false);
    expect(canSettle({})).toBe(false);
  });
});

describe("paymentPillValue", () => {
  it("shows a pending counter refund instead of 'refunded'", () => {
    expect(paymentPillValue({ payment_status: "refunded", refund_pending_paise: 40_000 })).toBe("refund_pending");
    expect(paymentPillValue({ payment_status: "refunded", refund_pending_paise: 0 })).toBe("refunded");
    expect(paymentPillValue({ payment_status: "paid", refund_pending_paise: 0 })).toBe("paid");
  });
});
