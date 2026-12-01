import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button, ButtonLink, Card, Countdown, Dialog, EmptyState, ErrorNotice, Notice, Skeleton, Spinner, StatusPill, Tabs, useToast } from "../design-system";
import { api, logout } from "../lib/api";
import { durationLabel, formatDateTime, formatDay, formatPaise, formatRange } from "../lib/format";
import { useFacility, useMyBookings } from "../lib/queries";
import { customerCancelMessage, paymentPillValue } from "../lib/refunds";
import { localPath, savePendingCheckout } from "../lib/selection";
import { useEnsureSession } from "../lib/session";
import type { Booking, Checkout } from "../lib/types";
import { CheckBookings } from "./CheckBookings";
import { CustomerSignIn } from "./CustomerSignIn";

/** Until online payment is live there is nothing to sign in for, so a phone number is enough (ADR-027). */
export function MyBookingsPage() {
  const facility = useFacility();
  const { session, checking } = useEnsureSession("customer");
  if (checking || facility.isPending) {
    return (
      <div className="flex justify-center pt-16">
        <Spinner />
      </div>
    );
  }
  if (facility.data?.online_booking_enabled === false && !session) return <CheckBookings />;
  return <SignedInBookings />;
}

function SignedInBookings() {
  const { session, checking } = useEnsureSession("customer");
  const [scope, setScope] = useState<"upcoming" | "past">("upcoming");
  const bookings = useMyBookings(scope, !!session);
  const [cancelling, setCancelling] = useState<Booking | null>(null);

  if (checking) {
    return (
      <div className="flex justify-center pt-16">
        <Spinner />
      </div>
    );
  }
  if (!session) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <h1 className="display text-5xl">My bookings</h1>
        <Card className="p-5">
          <CustomerSignIn askName={false} onDone={() => undefined} />
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">My bookings</h1>
          <p className="text-mist">{session.principal.name ?? "Player"} · {session.principal.phone_masked}</p>
        </div>
        <Button variant="ghost" onClick={() => void logout("customer")}>
          Sign out
        </Button>
      </div>
      <Tabs
        label="Bookings"
        value={scope}
        onChange={setScope}
        options={[
          { value: "upcoming", label: "Upcoming" },
          { value: "past", label: "Past" },
        ]}
      />
      {bookings.isPending ? (
        <Skeleton className="h-32" />
      ) : bookings.isError ? (
        <ErrorNotice error={bookings.error} />
      ) : bookings.data.length === 0 ? (
        <EmptyState
          title={scope === "upcoming" ? "No upcoming games" : "No past bookings yet"}
          action={scope === "upcoming" ? <ButtonLink to="/book">Book a court</ButtonLink> : undefined}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {bookings.data.map((b) => (
            <BookingCard key={b.id} booking={b} onCancel={() => setCancelling(b)} />
          ))}
        </ul>
      )}
      {cancelling ? <CancelDialog booking={cancelling} onClose={() => setCancelling(null)} /> : null}
    </div>
  );
}

function BookingCard({ booking: b, onCancel }: { booking: Booking; onCancel: () => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const pay = useMutation({
    mutationFn: () => api<Checkout>(`/me/bookings/${b.id}/payments`, { method: "POST", audience: "customer" }),
    onSuccess: (out) => {
      if (!out.payment) return;
      savePendingCheckout({
        bookingId: b.id,
        orderId: out.payment.checkout.order_id,
        amountPaise: out.payment.amount_paise,
        holdExpiresAt: out.booking.hold_expires_at,
      });
      navigate(`${localPath(out.payment.checkout.url)}?booking=${b.id}`);
    },
    onError: setError,
  });
  return (
    <Card as="li" className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-fog">
          {formatDay(b.start_at)} · {b.court.name}
        </p>
        <p className="scoreboard text-3xl">{formatRange(b.start_at, b.end_at)}</p>
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill kind="booking" value={b.status} />
          <StatusPill kind="payment" value={paymentPillValue(b)} />
          <span className="text-sm text-mist">
            {b.reference} · {formatPaise(b.total_paise)}
          </span>
        </div>
        {b.refund_pending_paise > 0 ? (
          <p className="text-sm text-warn">{formatPaise(b.refund_pending_paise)} refund to collect from the front desk.</p>
        ) : null}
        {b.status === "held" && b.hold_expires_at ? (
          <p className="text-sm text-warn">
            Held for <Countdown until={b.hold_expires_at} /> — pay to confirm.
          </p>
        ) : null}
        <ErrorNotice error={error} />
      </div>
      <div className="flex flex-wrap gap-2">
        {b.view_url ? (
          <Link to={localPath(b.view_url)} className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 font-semibold hover:bg-raised">
            Show QR
          </Link>
        ) : null}
        {b.status === "held" ? (
          <Button loading={pay.isPending} onClick={() => pay.mutate()}>
            Pay {formatPaise(b.balance_paise)}
          </Button>
        ) : null}
        {b.can_cancel ? (
          <Button variant="danger" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

function CancelDialog({ booking: b, onClose }: { booking: Booking; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const facility = useFacility();
  const policy = facility.data?.policy;
  const cutoff = policy ? durationLabel(policy.cancellation_cutoff_minutes) : null;
  const cancel = useMutation({
    mutationFn: () => api<Booking>(`/me/bookings/${b.id}/cancel`, { method: "POST", audience: "customer", body: { reason: null } }),
    onSuccess: async (out) => {
      await qc.invalidateQueries({ queryKey: ["my-bookings"] });
      toast({
        tone: "ok",
        title: "Booking cancelled",
        body: customerCancelMessage(b, out),
      });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancel this booking?"
      variant="sheet"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep booking
          </Button>
          <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel booking
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p>
          {b.court.name}, {formatDateTime(b.start_at)}.
        </p>
        {b.status === "confirmed" && b.paid_paise > 0 ? (
          b.refund_if_cancelled_paise > 0 ? (
            <p className="text-mist">
              You'll get a {b.refund_if_cancelled_percent}% refund ({formatPaise(b.refund_if_cancelled_paise)}). Online payments go
              back to your original payment method; cash and UPI paid at the desk are refunded there.
              {b.change_deadline ? ` This refund applies until ${formatDateTime(b.change_deadline)}.` : ""}
            </p>
          ) : (
            <Notice tone="warn" title="No refund">
              {cutoff ? `It's less than ${cutoff} before your session, so ` : ""}cancelling now doesn't refund anything. It does free the
              court for other players.
            </Notice>
          )
        ) : (
          <p className="text-mist">Nothing has been charged, so there's nothing to refund.</p>
        )}
        <ErrorNotice error={cancel.error} />
      </div>
    </Dialog>
  );
}
