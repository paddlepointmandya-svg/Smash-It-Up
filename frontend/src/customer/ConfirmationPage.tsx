import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, Check, Copy, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Button, Card, CourtGlyph, ErrorNotice, Spinner, StatusPill } from "../design-system";
import { api, apiBlobUrl } from "../lib/api";
import { courtLabel, durationLabel, formatDayLong, formatPaise, formatRange, sportLabel } from "../lib/format";
import { downloadIcs } from "../lib/ics";
import { useFacility } from "../lib/queries";
import { paymentPillValue } from "../lib/refunds";
import type { Booking } from "../lib/types";

export function ConfirmationPage() {
  const { reference = "" } = useParams();
  const [params] = useSearchParams();
  const k = params.get("k") ?? "";
  const facility = useFacility();
  const [copied, setCopied] = useState(false);
  const booking = useQuery({
    queryKey: ["public-booking", reference, k],
    queryFn: ({ signal }) => api<Booking>(`/public/bookings/${encodeURIComponent(reference)}`, { signal, bookingKey: k }),
    retry: false,
  });
  const [qrSrc, setQrSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!booking.data) return;
    let url: string | null = null;
    let cancelled = false;
    apiBlobUrl(`/public/bookings/${encodeURIComponent(booking.data.reference)}/qr.svg`, undefined, k)
      .then((u) => {
        if (cancelled) URL.revokeObjectURL(u);
        else setQrSrc((url = u));
      })
      .catch(() => setQrSrc(null));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [booking.data, k]);

  if (booking.isPending) {
    return (
      <div className="flex justify-center pt-16">
        <Spinner />
      </div>
    );
  }
  if (booking.isError) return <ErrorNotice error={booking.error} />;
  const b = booking.data;
  const confirmed = b.status === "confirmed" || b.status === "checked_in";
  const address = facility.data?.address.join(", ");

  async function copy() {
    try {
      await navigator.clipboard.writeText(b.reference);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the reference is visible anyway */
    }
  }

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-6">
      <header className="rise-in flex items-center gap-4">
        <CourtGlyph state={confirmed ? "available" : "closed"} sport={b.court.sport} className="w-14 shrink-0" />
        <div>
          <h1 className="display text-5xl">{confirmed ? "You're booked" : "Your booking"}</h1>
          <p className="text-mist">{b.court.name}</p>
        </div>
      </header>

      <Card className="flex flex-col items-center gap-4 p-5 text-center">
        <div className="flex items-center gap-2">
          <StatusPill kind="booking" value={b.status} />
          <StatusPill kind="payment" value={paymentPillValue(b)} />
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="group flex items-center gap-3 rounded-xl px-3 py-1"
          aria-label={`Booking reference ${b.reference}. Copy`}
        >
          <span className="scoreboard text-5xl tracking-wide text-lime" data-testid="booking-reference">
            {b.reference}
          </span>
          {copied ? <Check className="size-5 text-ok" aria-hidden /> : <Copy className="size-5 text-mist group-hover:text-chalk" aria-hidden />}
        </button>
        {confirmed ? (
          <>
            <div className="rounded-2xl bg-white p-3">
              {qrSrc ? (
                <img src={qrSrc} alt={`Check-in QR for booking ${b.reference}`} width={220} height={220} className="size-56" />
              ) : (
                <div className="flex size-56 items-center justify-center">
                  <Spinner />
                </div>
              )}
            </div>
            <p className="text-mist">Show this QR at reception when you arrive.</p>
          </>
        ) : null}
      </Card>

      <Card className="grid grid-cols-2 gap-4 p-5">
        <div className="col-span-2">
          <p className="text-sm text-fog">When</p>
          <p className="font-semibold">{formatDayLong(b.start_at)}</p>
          <p className="scoreboard text-3xl">{formatRange(b.start_at, b.end_at)}</p>
        </div>
        <div>
          <p className="text-sm text-fog">Duration</p>
          <p className="font-semibold">{durationLabel(b.duration_minutes)}</p>
        </div>
        <div>
          <p className="text-sm text-fog">Paid</p>
          <p className="font-semibold">{formatPaise(b.paid_paise)}</p>
        </div>
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant="secondary"
          className="flex-1"
          icon={<CalendarPlus className="size-5" aria-hidden />}
          onClick={() =>
            downloadIcs(`smash-it-up-${b.reference}.ics`, {
              uid: `${b.reference}@smashitup`,
              title: `${sportLabel(b.court.sport)} · ${courtLabel(b.court.name)}`,
              start: b.start_at,
              end: b.end_at,
              location: address || "Smash It Up",
              description: `Booking ${b.reference}. Show your QR at reception.`,
              url: window.location.href,
            })
          }
        >
          Add to calendar
        </Button>
        {facility.data?.maps_url ? (
          <a
            href={facility.data.maps_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-raised px-4 font-semibold hover:bg-deep"
          >
            <MapPin className="size-5" aria-hidden /> Directions
          </a>
        ) : null}
      </div>
      <p className="text-center text-sm text-fog">
        Need to change something? Open <Link to="/my-bookings" className="text-electric underline underline-offset-4">My bookings</Link>.
      </p>
    </div>
  );
}
