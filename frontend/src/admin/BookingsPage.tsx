import { MessageCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Button, Card, Dialog, EmptyState, ErrorNotice, Field, Input, Notice, Select, Skeleton, StatusPill, buttonClass } from "../design-system";
import { can, useSession } from "../lib/api";
import { waLink } from "../lib/contact";
import { MESSAGE_LABEL, type MessageKind, bookingMessage } from "../lib/messages";
import { courtLabel, formatDateTime, formatDay, formatPaise, formatRange, ymdIST } from "../lib/format";
import { useAdminBooking, useAdminBookings, useAdminRefunds } from "../lib/queries";
import { friendlyError } from "../lib/errors";
import { canSettle, paymentPillValue, refundMethodLabel, refundTotals } from "../lib/refunds";
import type { AdminBooking, AdminRefund, RefundRow } from "../lib/types";
import { type ActionTarget, CancelBookingDialog, CollectPaymentDialog, RescheduleDialog, SettleRefundDialog, useQuickAction } from "./actions";

const STATUSES = ["", "held", "confirmed", "checked_in", "completed", "cancelled", "no_show", "expired"];

type Dialogs = { kind: "collect" | "cancel" | "reschedule"; target: ActionTarget } | null;

function BookingActions({ b, onDialog }: { b: AdminBooking; onDialog: (d: Dialogs) => void }) {
  const session = useSession("staff");
  const quick = useQuickAction();
  const now = Date.now();
  const started = new Date(b.start_at).getTime() <= now;
  return (
    <div className="flex flex-wrap gap-2">
      {b.status === "confirmed" && can(session, "bookings.checkin") ? (
        <Button size="sm" loading={quick.isPending} onClick={() => quick.mutate({ id: b.id, action: "check-in" })}>
          Check in
        </Button>
      ) : null}
      {b.status === "checked_in" && can(session, "bookings.checkin") ? (
        <Button size="sm" variant="secondary" loading={quick.isPending} onClick={() => quick.mutate({ id: b.id, action: "check-out" })}>
          Check out
        </Button>
      ) : null}
      {b.status === "confirmed" && started && can(session, "bookings.checkin") ? (
        <Button size="sm" variant="ghost" onClick={() => quick.mutate({ id: b.id, action: "no-show" })}>
          No-show
        </Button>
      ) : null}
      {b.balance_paise > 0 && !["cancelled", "expired"].includes(b.status) && can(session, "payments.collect") ? (
        <Button size="sm" variant="secondary" onClick={() => onDialog({ kind: "collect", target: b })}>
          Collect {formatPaise(b.balance_paise)}
        </Button>
      ) : null}
      {["held", "confirmed"].includes(b.status) && can(session, "bookings.update") ? (
        <Button size="sm" variant="ghost" onClick={() => onDialog({ kind: "reschedule", target: b })}>
          Reschedule
        </Button>
      ) : null}
      {["held", "confirmed"].includes(b.status) && can(session, "bookings.cancel") ? (
        <Button size="sm" variant="danger" onClick={() => onDialog({ kind: "cancel", target: b })}>
          Cancel
        </Button>
      ) : null}
      {quick.error ? (
        <div className="basis-full">
          <ErrorNotice error={quick.error} />
        </div>
      ) : null}
    </div>
  );
}

type SettleTarget = { refund: RefundRow | AdminRefund; bookingReference: string | null } | null;

function RefundList({ refunds, bookingReference, onSettle }: { refunds: RefundRow[]; bookingReference: string; onSettle: (t: SettleTarget) => void }) {
  const session = useSession("staff");
  const mayCollect = can(session, "payments.collect");
  const pending = refundTotals(refunds).pending;
  return (
    <div>
      <h3 className="mb-2 font-bold">Refunds</h3>
      {pending > 0 ? (
        <div className="mb-2">
          <Notice tone="warn" title={`${formatPaise(pending)} awaiting cashier settlement`}>
            Counter refunds count as paid until the money is handed back to the player and marked refunded here.
          </Notice>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2 text-sm" aria-label="Refunds">
        {refunds.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{formatPaise(r.amount_paise)}</span>
                <StatusPill kind="refund" value={r.status} />
                {r.method ? <span className="text-mist">{refundMethodLabel(r.method)}</span> : null}
                {r.reference ? <span className="text-fog">· {r.reference}</span> : null}
              </span>
              <span className="text-fog">
                {r.reason ? `${r.reason} · ` : ""}
                {r.processed_at ? `refunded ${formatDateTime(r.processed_at)}` : `created ${formatDateTime(r.created_at)}`}
              </span>
            </span>
            {canSettle(r) && mayCollect ? (
              <Button size="sm" variant="secondary" onClick={() => onSettle({ refund: r, bookingReference })}>
                Mark refunded
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Counter refunds still owed to players, across all bookings (GET /admin/refunds). */
function PendingRefunds({ onOpen, onSettle }: { onOpen: (bookingId: string) => void; onSettle: (t: SettleTarget) => void }) {
  const session = useSession("staff");
  const mayCollect = can(session, "payments.collect");
  const refunds = useAdminRefunds("pending", mayCollect);
  if (!mayCollect || refunds.isPending) return null;
  if (refunds.isError) {
    return (
      <Notice tone="warn" title="Couldn't load pending refunds">
        {friendlyError(refunds.error).message} Refunds still show on each booking.
      </Notice>
    );
  }
  if (refunds.data.length === 0) return null;
  const total = refunds.data.reduce((sum, r) => sum + r.amount_paise, 0);
  return (
    <Card className="border-warn/40 p-4" aria-labelledby="pending-refunds">
      <h2 id="pending-refunds" className="mb-1 font-bold text-warn">
        Pending refunds · {formatPaise(total)}
      </h2>
      <p className="mb-3 text-sm text-mist">Hand the money back, then mark each one refunded.</p>
      <ul className="flex flex-col divide-y divide-line/60" aria-label="Pending refunds">
        {refunds.data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="font-semibold">{formatPaise(r.amount_paise)}</span>
              <span>{r.customer_name ?? "Walk-in guest"}</span>
              {r.booking_id && r.booking_reference ? (
                <button type="button" className="text-electric underline-offset-4 hover:underline" onClick={() => onOpen(r.booking_id!)}>
                  {r.booking_reference}
                </button>
              ) : (
                <span className="text-fog">Sale {r.sale_number}</span>
              )}
              <span className="text-sm text-fog">{formatDateTime(r.created_at)}</span>
            </span>
            <Button size="sm" variant="secondary" onClick={() => onSettle({ refund: r, bookingReference: r.booking_reference })}>
              Mark refunded
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * One tap opens WhatsApp with the message already written, so the desk sends it from the venue's own number.
 * Free and instant — no Meta account, no templates. Automatic sending is ADR-029, and it reuses this text.
 */
function WhatsAppRow({ b }: { b: AdminBooking }) {
  if (!b.customer_phone) {
    return <p className="text-sm text-fog">No phone on this booking, so there is nothing to message.</p>;
  }
  const kinds: MessageKind[] = b.status === "cancelled" ? ["cancelled"] : ["confirmed", "reminder"];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {kinds.map((kind) => (
        <a
          key={kind}
          className={buttonClass("secondary", "md")}
          href={waLink(b.customer_phone!, bookingMessage(kind, b))}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle className="size-4" aria-hidden /> {MESSAGE_LABEL[kind]}
        </a>
      ))}
      <span className="text-sm text-fog">Opens WhatsApp with the message ready — you press send.</span>
    </div>
  );
}

function BookingDetail({
  id,
  onClose,
  onDialog,
  onSettle,
}: {
  id: string;
  onClose: () => void;
  onDialog: (d: Dialogs) => void;
  onSettle: (t: SettleTarget) => void;
}) {
  const detail = useAdminBooking(id);
  const b = detail.data;
  return (
    <Dialog open onClose={onClose} title={b ? `Booking ${b.reference}` : "Booking"} wide>
      {detail.isPending ? (
        <Skeleton className="h-40" />
      ) : detail.isError ? (
        <ErrorNotice error={detail.error} />
      ) : b ? (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill kind="booking" value={b.status} />
            <StatusPill kind="payment" value={paymentPillValue(b)} />
            <span className="text-sm text-mist">Source: {b.source}</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-sm text-fog">When</p>
              <p className="font-semibold">{formatDay(b.start_at)}</p>
              <p className="scoreboard text-2xl">{formatRange(b.start_at, b.end_at)}</p>
              <p className="text-sm text-mist">{b.court.name}</p>
            </div>
            <div>
              <p className="text-sm text-fog">Player</p>
              <p className="font-semibold">{b.customer_name ?? "Walk-in guest"}</p>
              <p className="text-sm text-mist">{b.customer_phone ?? "No phone"}</p>
            </div>
            <div>
              <p className="text-sm text-fog">Money</p>
              <p className="font-semibold">
                {formatPaise(b.total_paise)} total · {formatPaise(b.paid_paise)} paid
              </p>
              {b.balance_paise > 0 && !["cancelled", "expired"].includes(b.status) ? (
                <p className="text-sm text-warn">{formatPaise(b.balance_paise)} due</p>
              ) : null}
              {b.refund_due_paise > 0 ? <p className="text-sm text-warn">{formatPaise(b.refund_due_paise)} to refund</p> : null}
              {b.refund_pending_paise > 0 ? <p className="text-sm text-warn">{formatPaise(b.refund_pending_paise)} refund pending at the counter</p> : null}
              {b.sale_number ? <p className="text-sm text-mist">Sale {b.sale_number}</p> : null}
            </div>
          </div>
          <BookingActions b={b} onDialog={onDialog} />
          <WhatsAppRow b={b} />
          {b.cancel_reason ? <p className="text-mist">Cancelled: {b.cancel_reason}</p> : null}
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 font-bold">History</h3>
              <ol className="flex flex-col gap-1.5 text-sm">
                {b.history.map((h, i) => (
                  <li key={i} className="flex justify-between gap-2 border-b border-line/60 pb-1.5">
                    <span>
                      {h.from_status ? `${h.from_status} → ` : ""}
                      <span className="font-semibold">{h.to_status}</span>
                      {h.reason ? <span className="text-fog"> · {h.reason}</span> : null}
                    </span>
                    <span className="shrink-0 text-fog">{formatDateTime(h.changed_at)}</span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="flex flex-col gap-4">
              <div>
                <h3 className="mb-2 font-bold">Payments</h3>
                {b.payments.length === 0 ? (
                  <p className="text-sm text-mist">None yet.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5 text-sm">
                    {b.payments.map((p) => (
                      <li key={p.id} className="flex justify-between gap-2 border-b border-line/60 pb-1.5">
                        <span>
                          {formatPaise(p.amount_paise)} · {p.method} · <span className="text-mist">{p.status}</span>
                          {p.reference ? <span className="text-fog"> · {p.reference}</span> : null}
                        </span>
                        <span className="shrink-0 text-fog">{formatDateTime(p.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {b.refunds.length > 0 ? <RefundList refunds={b.refunds} bookingReference={b.reference} onSettle={onSettle} /> : null}
            </div>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

export function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const [date, setDate] = useState(params.get("q") ? "" : ymdIST());
  const [status, setStatus] = useState("");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [debounced, setDebounced] = useState(q);
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [settling, setSettling] = useState<SettleTarget>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(q), 300);
    return () => clearTimeout(id);
  }, [q]);

  const list = useAdminBookings({ date, status, q: debounced, offset: 0 });

  return (
    <div className="flex flex-col gap-5">
      <h1 className="display text-5xl">Bookings</h1>
      <PendingRefunds onOpen={setOpenId} onSettle={setSettling} />
      <div className="grid gap-3 sm:grid-cols-[auto_auto_1fr]">
        <Field label="Day">{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Status">
          {(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s ? s.replace("_", " ") : "All statuses"}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Search" hint="Reference, name or last digits of a phone">
          {(p) => (
            <Input
              {...p}
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                if (params.get("q")) setParams({}, { replace: true });
              }}
              placeholder="SIU-7K4Q9M, Asha, 3210"
            />
          )}
        </Field>
      </div>

      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : list.isError ? (
        <ErrorNotice error={list.error} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No bookings match">Try another day or clear the search.</EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left">
              <thead className="border-b border-line text-sm text-fog">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Time</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Court</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Player</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((b) => (
                  <tr key={b.id} className="border-b border-line/50 last:border-0 hover:bg-raised/60">
                    <td className="px-4 py-3">
                      <button type="button" className="text-left" onClick={() => setOpenId(b.id)}>
                        <span className="scoreboard block text-xl">{formatRange(b.start_at, b.end_at)}</span>
                        <span className="text-sm text-fog">
                          {formatDay(b.start_at)} · {b.reference}
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3">{courtLabel(b.court.name)}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold">{b.customer_name ?? "Walk-in guest"}</p>
                      <p className="text-sm text-mist">{b.customer_phone_masked ?? ""}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        <StatusPill kind="booking" value={b.status} />
                        <StatusPill kind="payment" value={paymentPillValue(b)} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <p className="font-semibold">{formatPaise(b.total_paise)}</p>
                      <button type="button" className="text-sm text-electric underline-offset-4 hover:underline" onClick={() => setOpenId(b.id)}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-4 py-2 text-sm text-fog">{list.data.total} booking(s)</p>
        </Card>
      )}

      {openId ? <BookingDetail id={openId} onClose={() => setOpenId(null)} onDialog={setDialog} onSettle={setSettling} /> : null}
      {dialog?.kind === "collect" ? <CollectPaymentDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "cancel" ? <CancelBookingDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "reschedule" ? <RescheduleDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
      {settling ? <SettleRefundDialog refund={settling.refund} bookingReference={settling.bookingReference} onClose={() => setSettling(null)} /> : null}
    </div>
  );
}
