import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button, Dialog, ErrorNotice, Field, Input, Notice, Select, Skeleton, Textarea, useToast } from "../design-system";
import { ApiError, api, can, newIdempotencyKey, useSession } from "../lib/api";
import { addDays, durationLabel, formatDay, formatPaise, formatRange, formatTime, rupeesToPaise, ymdIST } from "../lib/format";
import { useAdminAvailability, useAdminBooking, useFacility } from "../lib/queries";
import { SETTLE_METHODS, defaultSettleMethod, refundSummary, refundTotals } from "../lib/refunds";
import type { AdminBooking, AdminRefund, RefundRow, SettleMethod } from "../lib/types";

/** Anything with enough booking info to act on (full admin booking or a live-board entry). */
export interface ActionTarget {
  id: string;
  reference: string;
  status: string;
  payment_status: string;
  start_at: string;
  end_at: string;
  total_paise: number;
  balance_paise?: number;
  paid_paise?: number;
  customer_name: string | null;
  court?: { id: string; name: string };
  duration_minutes?: number;
  discount_paise?: number;
  /** Known refunds before acting, so a toast reports only what this action created. */
  refunds?: RefundRow[];
}

export function useInvalidateDesk() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["admin"] });
}

/** check-in / check-out / no-show — one-tap actions with toast feedback. */
export function useQuickAction() {
  const toast = useToast();
  const invalidate = useInvalidateDesk();
  return useMutation({
    mutationFn: ({ id, action, override }: { id: string; action: "check-in" | "check-out" | "no-show"; override?: boolean }) =>
      api<AdminBooking>(`/admin/bookings/${id}/${action}`, {
        method: "POST",
        audience: "staff",
        body: action === "check-in" ? { override: !!override } : undefined,
      }),
    onSuccess: async (b, vars) => {
      await invalidate();
      const verb = vars.action === "check-in" ? "Checked in" : vars.action === "check-out" ? "Checked out" : "Marked no-show";
      toast({ tone: "ok", title: `${verb} · ${b.reference}`, body: `${b.court.name}, ${formatRange(b.start_at, b.end_at)}` });
    },
  });
}

type CollectProps = { target: ActionTarget; onClose: () => void; onPaid?: () => void };

/**
 * Counter payment. Live-board entries carry no balance, so fetch the booking first rather than
 * pre-filling the full total for a part-paid booking.
 */
export function CollectPaymentDialog(props: CollectProps) {
  const known = props.target.balance_paise;
  const detail = useAdminBooking(known === undefined ? props.target.id : null);
  if (known !== undefined) return <CollectPaymentForm {...props} balance={known} />;
  if (detail.data) return <CollectPaymentForm {...props} balance={detail.data.balance_paise} />;
  return (
    <Dialog open onClose={props.onClose} title={`Collect payment · ${props.target.reference}`}>
      {detail.isError ? <ErrorNotice error={detail.error} /> : <Skeleton className="h-40" />}
    </Dialog>
  );
}

function CollectPaymentForm({ target, onClose, onPaid, balance }: CollectProps & { balance: number }) {
  const toast = useToast();
  const invalidate = useInvalidateDesk();
  const [method, setMethod] = useState("cash");
  const [amount, setAmount] = useState(String(balance / 100));
  const [reference, setReference] = useState("");
  const [key] = useState(newIdempotencyKey);
  const paise = rupeesToPaise(amount);
  const collect = useMutation({
    mutationFn: () =>
      api<AdminBooking>(`/admin/bookings/${target.id}/payments`, {
        method: "POST",
        audience: "staff",
        idempotencyKey: key,
        body: { method, amount_paise: paise, reference: reference.trim() || null },
      }),
    onSuccess: async (b) => {
      await invalidate();
      toast({ tone: "ok", title: `Collected ${formatPaise(paise ?? 0)}`, body: `${b.reference} · ${method.toUpperCase()}` });
      onPaid?.();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Collect payment · ${target.reference}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button loading={collect.isPending} disabled={!paise || paise <= 0} onClick={() => collect.mutate()}>
            Record {paise ? formatPaise(paise) : ""} {method === "cash" ? "cash" : method.toUpperCase()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-mist">
          {target.customer_name ?? "Walk-in guest"} · balance due <span className="font-semibold text-chalk">{formatPaise(balance)}</span>
        </p>
        <div role="group" aria-label="Payment method" className="grid grid-cols-3 gap-2">
          {[
            ["cash", "Cash"],
            ["upi", "UPI"],
            ["card", "Card"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={method === value}
              onClick={() => setMethod(value ?? "cash")}
              className={
                method === value
                  ? "min-h-12 rounded-xl border border-lime bg-lime/10 font-semibold text-lime"
                  : "min-h-12 rounded-xl border border-line font-semibold text-mist hover:text-chalk"
              }
            >
              {label}
            </button>
          ))}
        </div>
        <Field label="Amount (₹)" error={paise === null ? "Enter an amount like 600 or 600.50" : null}>
          {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
        {method !== "cash" ? (
          <Field label={method === "upi" ? "UPI reference (UTR), optional" : "Card slip number, optional"}>
            {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />}
          </Field>
        ) : null}
        {collect.error instanceof ApiError && collect.error.code === "hold_expired" ? (
          <Notice tone="danger" title="This hold lapsed and lost its slot">
            Nothing was recorded. Book the player again from Walk-in, then take the payment there.
          </Notice>
        ) : (
          <ErrorNotice error={collect.error} />
        )}
      </div>
    </Dialog>
  );
}

export function CancelBookingDialog({ target, onClose }: { target: ActionTarget; onClose: () => void }) {
  const session = useSession("staff");
  const canRefund = can(session, "payments.refund");
  const toast = useToast();
  const invalidate = useInvalidateDesk();
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"none" | "full" | "policy" | "custom">(canRefund ? "policy" : "none");
  const [custom, setCustom] = useState("");
  const paid = target.paid_paise ?? 0;
  const cancel = useMutation({
    mutationFn: () =>
      api<AdminBooking>(`/admin/bookings/${target.id}/cancel`, {
        method: "POST",
        audience: "staff",
        body: { reason: reason.trim(), refund_mode: mode, refund_amount_paise: mode === "custom" ? rupeesToPaise(custom) : null },
      }),
    onSuccess: async (b) => {
      await invalidate();
      const before = new Set((target.refunds ?? []).map((r) => r.id));
      const totals = refundTotals(b.refunds, before);
      toast({ tone: totals.failed ? "danger" : "ok", title: `Cancelled ${b.reference}`, body: refundSummary(totals) });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cancel ${target.reference}?`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep booking
          </Button>
          <Button variant="danger" loading={cancel.isPending} disabled={reason.trim().length < 2} onClick={() => cancel.mutate()}>
            Cancel booking
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-mist">
          {target.customer_name ?? "Walk-in guest"} · {formatDay(target.start_at)} {formatRange(target.start_at, target.end_at)} ·{" "}
          {paid > 0 ? `${formatPaise(paid)} paid` : "nothing paid"}
        </p>
        <Field label="Reason">
          {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Customer called to cancel" />}
        </Field>
        {paid > 0 ? (
          canRefund ? (
            <Field label="Refund">
              {(p) => (
                <Select {...p} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                  <option value="policy">As per policy</option>
                  <option value="full">Full refund ({formatPaise(paid)})</option>
                  <option value="custom">Custom amount</option>
                  <option value="none">No refund</option>
                </Select>
              )}
            </Field>
          ) : (
            <p className="rounded-xl border border-line px-3 py-2 text-sm text-mist">
              Refunds need a manager. This cancellation won't refund the {formatPaise(paid)} paid.
            </p>
          )
        ) : null}
        {mode === "custom" ? (
          <Field label="Refund amount (₹)">{(p) => <Input {...p} inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value)} />}</Field>
        ) : null}
        <ErrorNotice error={cancel.error} />
      </div>
    </Dialog>
  );
}

export function RescheduleDialog({ target, onClose }: { target: ActionTarget; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateDesk();
  const session = useSession("staff");
  const canOverride = can(session, "bookings.override");
  const [customPrice, setCustomPrice] = useState("");
  const override = customPrice.trim() ? rupeesToPaise(customPrice) : undefined;
  const facility = useFacility();
  const durations = facility.data?.policy.allowed_durations ?? [60, 90, 120];
  const today = ymdIST();
  const [date, setDate] = useState(ymdIST(new Date(target.start_at)));
  const [duration, setDuration] = useState(target.duration_minutes ?? 60);
  const [courtId, setCourtId] = useState(target.court?.id ?? "");
  const [start, setStart] = useState<string | null>(null);
  const availability = useAdminAvailability(date, duration);
  const courts = availability.data?.courts ?? [];
  const stale = availability.isPlaceholderData;
  const slots = useMemo(
    () => (stale ? [] : (courts.find((c) => c.court.id === courtId)?.slots.filter((s) => s.available) ?? [])),
    [courts, courtId, stale],
  );
  const move = useMutation({
    mutationFn: () =>
      api<AdminBooking>(`/admin/bookings/${target.id}/reschedule`, {
        method: "POST",
        audience: "staff",
        body: {
          start_at: start,
          duration_minutes: duration,
          court_id: courtId || null,
          ...(canOverride && override != null ? { price_override_paise: override } : {}),
        },
      }),
    onSuccess: async (b) => {
      await invalidate();
      const delta = b.total_paise - target.total_paise;
      toast({
        tone: "ok",
        title: `Moved ${b.reference}`,
        body: `${b.court.name}, ${formatDay(b.start_at)} ${formatRange(b.start_at, b.end_at)}${delta ? ` · price ${delta > 0 ? "+" : ""}${formatPaise(delta)}` : ""}`,
      });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reschedule ${target.reference}`}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button loading={move.isPending} disabled={!start || override === null} onClick={() => move.mutate()}>
            Move booking
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date">
            {(p) => <Input {...p} type="date" min={today} max={addDays(today, 60)} value={date} onChange={(e) => { setDate(e.target.value); setStart(null); }} />}
          </Field>
          <Field label="Duration">
            {(p) => (
              <Select {...p} value={duration} onChange={(e) => { setDuration(Number(e.target.value)); setStart(null); }}>
                {durations.map((d) => (
                  <option key={d} value={d}>
                    {durationLabel(d)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Court">
            {(p) => (
              <Select {...p} value={courtId} onChange={(e) => { setCourtId(e.target.value); setStart(null); }}>
                {courts.map((c) => (
                  <option key={c.court.id} value={c.court.id}>
                    {c.court.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div role="group" aria-label="New start time" className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-6">
          {slots.map((s) => (
            <button
              key={s.start_at}
              type="button"
              aria-pressed={start === s.start_at}
              onClick={() => setStart(s.start_at)}
              className={
                start === s.start_at
                  ? "min-h-12 rounded-xl border border-lime bg-lime px-2 font-semibold text-night"
                  : "min-h-12 rounded-xl border border-line px-2 text-sm hover:border-lime/60"
              }
            >
              {formatTime(s.start_at)}
              <span className="block text-xs opacity-80">{formatPaise(s.price_paise ?? 0)}</span>
            </button>
          ))}
          {!availability.isPending && slots.length === 0 ? <p className="col-span-full text-mist">No free slots for that choice.</p> : null}
        </div>
        {target.discount_paise ? (
          <p className="text-sm text-mist">
            Slot prices are list prices. The booking keeps its agreed {formatPaise(target.discount_paise)} discount.
          </p>
        ) : null}
        {canOverride ? (
          <Field label="New agreed total (₹), optional" hint="Leave blank to price from the list and keep the agreed discount." error={override === null ? "Enter an amount like 600 or 600.50" : null}>
            {(p) => <Input {...p} inputMode="decimal" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} className="sm:max-w-48" />}
          </Field>
        ) : null}
        <ErrorNotice error={move.error} />
      </div>
    </Dialog>
  );
}

/** Hand a pending counter refund back to the player and record how (POST /admin/refunds/{id}/settle). */
export function SettleRefundDialog({
  refund,
  bookingReference,
  onClose,
}: {
  refund: RefundRow | AdminRefund;
  bookingReference?: string | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const invalidate = useInvalidateDesk();
  const [method, setMethod] = useState<SettleMethod>(defaultSettleMethod(refund.method));
  const [reference, setReference] = useState("");
  const settle = useMutation({
    mutationFn: () =>
      api<AdminRefund>(`/admin/refunds/${refund.id}/settle`, {
        method: "POST",
        audience: "staff",
        body: { method, reference: reference.trim() || null },
      }),
    onSuccess: async (r) => {
      await invalidate();
      const label = SETTLE_METHODS.find((m) => m.value === method)?.label ?? method;
      toast({ tone: "ok", title: `Refunded ${formatPaise(r.amount_paise)}`, body: `${r.booking_reference ?? bookingReference ?? r.sale_number} · ${label}` });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Mark ${formatPaise(refund.amount_paise)} refunded`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Not yet
          </Button>
          <Button loading={settle.isPending} onClick={() => settle.mutate()}>
            Money handed back
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-mist">
          Confirm only after the player has the money.{bookingReference ? ` Booking ${bookingReference}.` : ""}
          {refund.reason ? ` Reason: ${refund.reason}.` : ""}
        </p>
        <Field label="Refunded by">
          {(p) => (
            <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as SettleMethod)}>
              {SETTLE_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {method !== "cash" ? (
          <Field label="Reference (UTR, slip or note), optional">
            {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />}
          </Field>
        ) : null}
        <ErrorNotice error={settle.error} />
      </div>
    </Dialog>
  );
}
