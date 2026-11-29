import { Mail, MapPin, Phone } from "lucide-react";
import { Card, Skeleton } from "../design-system";
import { durationLabel } from "../lib/format";
import { useFacility } from "../lib/queries";

export function ContactPage() {
  const facility = useFacility();
  const f = facility.data;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <h1 className="display text-5xl">Visit Smash It Up</h1>
      {facility.isPending || !f ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <Card className="flex flex-col gap-3 p-5">
            <p className="text-lg font-bold">{f.name}</p>
            {f.address.length ? (
              <address className="not-italic text-mist">
                {f.address.map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </address>
            ) : (
              <p className="text-mist">Address coming soon. Ask reception for directions.</p>
            )}
            <div className="flex flex-wrap gap-4 pt-1">
              {f.maps_url ? (
                <a className="inline-flex items-center gap-2 font-semibold text-electric" href={f.maps_url} target="_blank" rel="noreferrer">
                  <MapPin className="size-5" aria-hidden /> Directions
                </a>
              ) : null}
              {f.phone ? (
                <a className="inline-flex items-center gap-2 font-semibold text-electric" href={`tel:${f.phone}`}>
                  <Phone className="size-5" aria-hidden /> {f.phone}
                </a>
              ) : null}
              {f.email ? (
                <a className="inline-flex items-center gap-2 font-semibold text-electric" href={`mailto:${f.email}`}>
                  <Mail className="size-5" aria-hidden /> {f.email}
                </a>
              ) : null}
            </div>
          </Card>
          <Card className="flex flex-col gap-2 p-5">
            <h2 className="text-lg font-bold">Booking rules</h2>
            <ul className="list-disc space-y-1 pl-5 text-mist">
              <li>Sessions of {f.policy.allowed_durations.map(durationLabel).join(", ")}.</li>
              <li>Book up to {f.policy.max_advance_days} days ahead.</li>
              <li>Unpaid holds are released after {f.policy.hold_minutes} minutes.</li>
              <li>
                Cancel online up to {durationLabel(f.policy.cancellation_cutoff_minutes)} before start for a{" "}
                {f.policy.refund_percent_before_cutoff}% refund.
              </li>
              {f.policy.late_cancellation_allowed ? (
                <li>
                  Later cancellations{" "}
                  {f.policy.refund_percent_after_cutoff > 0 ? `get a ${f.policy.refund_percent_after_cutoff}% refund` : "aren't refunded"}, but
                  you can still cancel to free the court.
                </li>
              ) : null}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
