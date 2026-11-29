import { useQuery } from "@tanstack/react-query";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Button, ButtonLink, Card, Countdown, ErrorNotice, Notice, Spinner } from "../design-system";
import { api } from "../lib/api";
import { formatPaise } from "../lib/format";
import { useMyBooking } from "../lib/queries";
import { checkoutPath, loadPendingCheckout, localPath, savePendingCheckout } from "../lib/selection";
import { useEnsureSession } from "../lib/session";
import type { Checkout, MockOrder } from "../lib/types";

/** Development stand-in for the payment gateway. Real money never moves here. */
export function MockPayPage() {
  const { orderId = "" } = useParams();
  const [params] = useSearchParams();
  const bookingId = params.get("booking") ?? loadPendingCheckout()?.bookingId ?? "";
  const navigate = useNavigate();
  const pending = loadPendingCheckout();
  const [busy, setBusy] = useState<"success" | "failure" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const order = useQuery({
    queryKey: ["mock-order", orderId],
    queryFn: ({ signal }) => api<MockOrder>(`/dev/mock-gateway/orders/${orderId}`, { signal }),
    retry: false,
  });

  async function simulate(outcome: "success" | "failure") {
    setBusy(outcome);
    setError(null);
    try {
      await api(`/dev/mock-gateway/orders/${orderId}/simulate`, { method: "POST", body: { outcome } });
      navigate(`/booking-status/${bookingId}`, { replace: true });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div role="alert" className="rounded-2xl border-2 border-dashed border-warn bg-warn/10 p-4 text-center">
        <p className="display text-3xl text-warn">Test payment</p>
        <p className="text-chalk">No money moves. This page stands in for the payment gateway during development.</p>
      </div>
      <Card className="flex flex-col gap-4 p-5">
        {order.isPending ? (
          <Spinner />
        ) : order.isError ? (
          <ErrorNotice error={order.error} />
        ) : (
          <>
            <div className="flex items-end justify-between">
              <div>
                <p className="text-sm text-mist">{order.data.merchant}</p>
                <p className="font-mono text-xs text-fog">{order.data.order_id}</p>
              </div>
              <p className="scoreboard text-4xl text-lime">{formatPaise(order.data.amount_paise)}</p>
            </div>
            {pending?.holdExpiresAt ? (
              <p className="text-mist">
                Court held for <Countdown until={pending.holdExpiresAt} className="text-chalk" />
              </p>
            ) : null}
            <ErrorNotice error={error} />
            <Button size="lg" loading={busy === "success"} disabled={!!busy} onClick={() => void simulate("success")}>
              Pay {formatPaise(order.data.amount_paise)} (simulate success)
            </Button>
            <Button variant="danger" loading={busy === "failure"} disabled={!!busy} onClick={() => void simulate("failure")}>
              Simulate a failed payment
            </Button>
          </>
        )}
      </Card>
    </div>
  );
}

const POLL_LIMIT_MS = 60_000;

/** Waits for the server-side (webhook) confirmation — the browser never decides a payment succeeded. */
export function PaymentStatusPage() {
  const { bookingId = "" } = useParams();
  const navigate = useNavigate();
  const { session, checking } = useEnsureSession("customer");
  const [startedAt] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const booking = useMyBooking(session ? bookingId : undefined, !timedOut);
  const b = booking.data;

  useEffect(() => {
    const id = setTimeout(() => setTimedOut(true), Math.max(0, POLL_LIMIT_MS - (Date.now() - startedAt)));
    return () => clearTimeout(id);
  }, [startedAt]);

  useEffect(() => {
    if (b?.status === "confirmed" && b.view_url) navigate(localPath(b.view_url), { replace: true });
  }, [b, navigate]);

  async function retry() {
    setRetrying(true);
    setError(null);
    try {
      const out = await api<Checkout>(`/me/bookings/${bookingId}/payments`, { method: "POST", audience: "customer" });
      if (out.payment) {
        savePendingCheckout({
          bookingId,
          orderId: out.payment.checkout.order_id,
          amountPaise: out.payment.amount_paise,
          holdExpiresAt: out.booking.hold_expires_at,
        });
        navigate(checkoutPath(out.payment.checkout.url, bookingId), { replace: true });
      }
    } catch (e) {
      setError(e);
    } finally {
      setRetrying(false);
    }
  }

  if (checking || (session && booking.isPending)) {
    return (
      <div className="flex flex-col items-center gap-3 pt-16 text-mist">
        <Spinner />
        <p>Confirming your payment…</p>
      </div>
    );
  }
  if (!session) {
    return <Notice tone="warn" title="Sign in to see this booking">Open My bookings and confirm your number.</Notice>;
  }
  if (booking.isError) return <ErrorNotice error={booking.error} />;
  if (!b) return null;

  const failed = b.status === "held" && b.payment_status === "unpaid";
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 pt-4">
      {b.status === "confirmed" ? (
        <Notice tone="ok" title="Payment received">
          Opening your booking…
        </Notice>
      ) : failed ? (
        <>
          <div className="flex items-center gap-3">
            <TriangleAlert className="size-8 text-danger" aria-hidden />
            <h1 className="display text-4xl">Payment didn't go through</h1>
          </div>
          {b.hold_expires_at ? (
            <p className="text-mist">
              Your court is still held for <Countdown until={b.hold_expires_at} className="text-chalk" />. Try again before it's released.
            </p>
          ) : null}
          <ErrorNotice error={error} />
          <Button size="lg" loading={retrying} onClick={() => void retry()}>
            Try paying again
          </Button>
        </>
      ) : b.status === "expired" ? (
        <>
          <div className="flex items-center gap-3">
            <TriangleAlert className="size-8 text-warn" aria-hidden />
            <h1 className="display text-4xl">Your hold expired</h1>
          </div>
          {b.refund_pending_paise > 0 ? (
          <Notice tone="warn" title="Refund pending">
            Your payment arrived after the court was released. {formatPaise(b.refund_pending_paise)} is being refunded; the front desk
            will confirm when it is done.
          </Notice>
        ) : b.payment_status === "refunded" || b.payment_status === "partially_refunded" ? (
            <Notice tone="ok" title="Refund issued">
              Your payment arrived after the court was released, so we refunded it to your original payment method. It can take a
              few working days to reach your account, depending on your bank.
            </Notice>
          ) : (
            <p className="text-mist">
              The court was released before your payment was completed. If any money was taken, it is refunded automatically.
            </p>
          )}
          <p className="text-mist">Booking {b.reference} was not confirmed.</p>
          <ButtonLink to="/book" size="lg">
            Pick a new time
          </ButtonLink>
        </>
      ) : b.status === "cancelled" ? (
        <Notice tone="warn" title="This booking was cancelled" />
      ) : (
        <div className="flex flex-col items-center gap-3 pt-8 text-center">
          {timedOut ? <CircleCheck className="size-8 text-fog" aria-hidden /> : <Spinner />}
          <p className="text-lg">{timedOut ? "Still waiting for the payment confirmation." : "Confirming your payment…"}</p>
          <p className="text-mist">Booking {b.reference} · {formatPaise(b.total_paise)}</p>
          {timedOut ? (
            <Button variant="secondary" onClick={() => void booking.refetch()}>
              Check again
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
