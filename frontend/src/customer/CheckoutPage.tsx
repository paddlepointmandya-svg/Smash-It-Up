import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { Button, ButtonLink, Card, ErrorNotice, Pill, Spinner } from "../design-system";
import { api, logout } from "../lib/api";
import { errorCode } from "../lib/errors";
import { durationLabel, formatDayLong, formatPaise, formatRange } from "../lib/format";
import { useFacility } from "../lib/queries";
import { checkoutPath, clearSelection, loadSelection, localPath, savePendingCheckout } from "../lib/selection";
import { useEnsureSession } from "../lib/session";
import type { Checkout } from "../lib/types";
import { CustomerSignIn } from "./CustomerSignIn";

export function CheckoutPage() {
  const navigate = useNavigate();
  const [selection] = useState(loadSelection);
  const { session, checking } = useEnsureSession("customer");
  const facility = useFacility();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (!selection) return <Navigate to="/book" replace />;

  async function holdAndPay() {
    if (!selection) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api<Checkout>("/me/bookings", {
        method: "POST",
        audience: "customer",
        idempotencyKey: selection.idempotencyKey,
        body: {
          court_id: selection.courtId,
          start_at: selection.startAt,
          duration_minutes: selection.durationMinutes,
          source: selection.qrCode ? "qr" : "online",
          qr_code: selection.qrCode,
        },
      });
      if (!out.payment) {
        clearSelection();
        navigate(out.booking.view_url ? localPath(out.booking.view_url) : "/my-bookings", { replace: true });
        return;
      }
      savePendingCheckout({
        bookingId: out.booking.id,
        orderId: out.payment.checkout.order_id,
        amountPaise: out.payment.amount_paise,
        holdExpiresAt: out.booking.hold_expires_at,
      });
      clearSelection();
      navigate(checkoutPath(out.payment.checkout.url, out.booking.id));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const code = errorCode(error);
  const holdMinutes = facility.data?.policy.hold_minutes ?? 10;

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-6">
      <h1 className="display text-5xl">Confirm and pay</h1>

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold">{selection.courtName}</p>
            <p className="text-mist">{formatDayLong(selection.startAt)}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            {selection.labels.map((l) => (
              <Pill key={l} tone="blue">
                {l}
              </Pill>
            ))}
          </div>
        </div>
        <p className="scoreboard text-4xl">{formatRange(selection.startAt, selection.endAt)}</p>
        <div className="flex items-end justify-between border-t border-line pt-3">
          <span className="text-mist">{durationLabel(selection.durationMinutes)} · GST included</span>
          <span className="scoreboard text-3xl text-lime">{formatPaise(selection.pricePaise)}</span>
        </div>
      </Card>

      {checking ? (
        <Spinner />
      ) : !session ? (
        <Card className="p-5">
          <h2 className="mb-4 text-lg font-bold">Confirm your mobile number</h2>
          <CustomerSignIn askName onDone={() => undefined} />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-mist">
            Booking as <span className="font-semibold text-chalk">{session.principal.name ?? session.principal.phone_masked}</span>{" "}
            ({session.principal.phone_masked}).{" "}
            <button type="button" className="underline underline-offset-4 hover:text-chalk" onClick={() => void logout("customer")}>
              Not you?
            </button>
          </p>
          <ErrorNotice error={error} />
          {code === "slot_unavailable" || code === "in_the_past" ? (
            <ButtonLink to={`/book/${selection.courtSlug}`} variant="secondary" size="lg" onClick={clearSelection}>
              Pick another time
            </ButtonLink>
          ) : code === "hold_limit_reached" ? (
            <ButtonLink to="/my-bookings" variant="secondary" size="lg">
              Open my bookings
            </ButtonLink>
          ) : (
            <Button size="lg" loading={busy} onClick={() => void holdAndPay()}>
              Hold slot and pay {formatPaise(selection.pricePaise)}
            </Button>
          )}
          <p className="text-sm text-fog">
            We hold the court for {holdMinutes} minutes while you pay. Unpaid holds are released automatically.
          </p>
        </div>
      )}
    </div>
  );
}
