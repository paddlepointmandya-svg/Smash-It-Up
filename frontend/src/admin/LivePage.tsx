import { clsx } from "clsx";
import { useState } from "react";
import { Link } from "react-router";
import {
  Button,
  ButtonLink,
  Card,
  CourtGlyph,
  ErrorNotice,
  Notice,
  Skeleton,
  StatusPill,
} from "../design-system";
import { can, useSession } from "../lib/api";
import {
  formatDayLong,
  formatPaise,
  formatRange,
  formatTime,
  minuteOfDayIST,
} from "../lib/format";
import { useLive, usePricingRules } from "../lib/queries";
import type { BoardEntry, CourtBoard } from "../lib/types";
import {
  type ActionTarget,
  CollectPaymentDialog,
  useQuickAction,
} from "./actions";

const STATE_COPY: Record<string, string> = {
  available: "Free now",
  booked: "Booked · awaiting check-in",
  in_play: "In play",
  held: "Held · awaiting payment",
  maintenance: "Maintenance",
  closed: "Closed",
};

function asTarget(e: BoardEntry, court: CourtBoard["court"]): ActionTarget {
  return { ...e, id: e.booking_id, court: { id: court.id, name: court.name } };
}

/** Day strip from 5 AM to 11 PM with each booking drawn to scale. */
function DayStrip({
  entries,
  nowIso,
}: {
  entries: BoardEntry[];
  nowIso: string;
}) {
  const startMin = 5 * 60;
  const span = 18 * 60;
  const pos = (iso: string) =>
    Math.min(100, Math.max(0, ((minuteOfDayIST(iso) - startMin) / span) * 100));
  return (
    <div
      className="relative h-8 overflow-hidden rounded-lg border border-line bg-night"
      aria-hidden
    >
      {entries
        .filter((e) => !["cancelled", "expired"].includes(e.status))
        .map((e) => (
          <div
            key={e.booking_id}
            className={clsx(
              "absolute inset-y-1 rounded",
              e.status === "checked_in"
                ? "bg-electric/70"
                : e.status === "held"
                  ? "bg-warn/60"
                  : e.status === "confirmed"
                    ? "bg-electric/35"
                    : "bg-fog/30",
            )}
            style={{
              left: `${pos(e.start_at)}%`,
              width: `${Math.max(1, pos(e.end_at) - pos(e.start_at))}%`,
            }}
          />
        ))}
      <div
        className="absolute inset-y-0 w-0.5 bg-lime"
        style={{ left: `${pos(nowIso)}%` }}
      />
    </div>
  );
}

function CourtCard({ board, nowIso }: { board: CourtBoard; nowIso: string }) {
  const session = useSession("staff");
  const quick = useQuickAction();
  const [collect, setCollect] = useState<ActionTarget | null>(null);
  const cur = board.current;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-start gap-4">
        <CourtGlyph state={board.state} sport={board.court.sport} className="w-20 shrink-0 sm:w-24" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="scoreboard text-3xl">{board.court.name}</h2>
            <StatusPill kind="court" value={board.state} />
          </div>
          <p
            className={clsx(
              "text-lg font-semibold",
              board.state === "available" ? "text-lime" : "text-chalk",
            )}
          >
            {STATE_COPY[board.state]}
          </p>
          {cur ? (
            <div className="flex flex-col gap-1">
              <p className="text-mist">
                <span className="font-semibold text-chalk">
                  {cur.customer_name ?? "Walk-in guest"}
                </span>{" "}
                · {cur.reference} · {formatRange(cur.start_at, cur.end_at)}
              </p>
              <div className="flex flex-wrap gap-2">
                <StatusPill kind="payment" value={cur.payment_status} />
              </div>
            </div>
          ) : null}
          <p className="text-sm text-fog">
            {board.state === "available" && board.until
              ? `Free until ${formatTime(board.until)}`
              : board.next_free_at
                ? `Next free at ${formatTime(board.next_free_at)}`
                : board.until
                  ? `Until ${formatTime(board.until)}`
                  : ""}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {cur?.status === "confirmed" && can(session, "bookings.checkin") ? (
          <Button
            loading={quick.isPending}
            onClick={() =>
              quick.mutate({ id: cur.booking_id, action: "check-in" })
            }
          >
            Check in
          </Button>
        ) : null}
        {cur?.status === "checked_in" && can(session, "bookings.checkin") ? (
          <Button
            variant="secondary"
            loading={quick.isPending}
            onClick={() =>
              quick.mutate({ id: cur.booking_id, action: "check-out" })
            }
          >
            Check out
          </Button>
        ) : null}
        {cur &&
        ["unpaid", "partially_paid"].includes(cur.payment_status) &&
        can(session, "payments.collect") ? (
          <Button
            variant="secondary"
            onClick={() => setCollect(asTarget(cur, board.court))}
          >
            {cur.payment_status === "unpaid"
              ? `Collect ${formatPaise(cur.total_paise)}`
              : "Collect balance"}
          </Button>
        ) : null}
        {board.state === "available" && can(session, "bookings.create") ? (
          <ButtonLink
            to={`/admin/walk-in?court=${board.court.id}`}
            variant="primary"
          >
            Book now
          </ButtonLink>
        ) : null}
      </div>
      <ErrorNotice error={quick.error} />

      <DayStrip entries={board.today} nowIso={nowIso} />

      <div>
        <h3 className="mb-2 text-sm font-bold text-fog">Up next</h3>
        {board.upcoming.length === 0 ? (
          <p className="text-mist">Nothing else booked today.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line/60">
            {board.upcoming.map((e) => (
              <li
                key={e.booking_id}
                className="flex items-center justify-between gap-3 py-2"
              >
                <span className="scoreboard w-32 shrink-0 text-lg">
                  {formatRange(e.start_at, e.end_at)}
                </span>
                <Link
                  to={`/admin/bookings?q=${e.reference}`}
                  className="min-w-0 flex-1 truncate hover:text-lime"
                >
                  {e.customer_name ?? "Walk-in guest"}{" "}
                  <span className="text-fog">· {e.reference}</span>
                </Link>
                <StatusPill kind="booking" value={e.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {collect ? (
        <CollectPaymentDialog
          target={collect}
          onClose={() => setCollect(null)}
        />
      ) : null}
    </Card>
  );
}

export function LivePage() {
  const live = useLive();
  const rules = usePricingRules();
  const noPrice =
    rules.data !== undefined && !rules.data.some((r) => r.is_active);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Live courts</h1>
          <p className="text-mist">
            {live.data
              ? `${formatDayLong(live.data.now)} · ${formatTime(live.data.now)}`
              : "Loading…"}
          </p>
        </div>
        <ButtonLink to="/admin/walk-in" size="lg">
          New walk-in
        </ButtonLink>
      </header>
      {noPrice ? (
        <Notice
          tone="danger"
          title="Courts can't be booked: no price is switched on"
        >
          Open{" "}
          <Link to="/admin/pricing" className="underline">
            Pricing
          </Link>{" "}
          and press “Turn on”, or add a price.
        </Notice>
      ) : null}
      {live.isPending ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
        </div>
      ) : live.isError ? (
        <ErrorNotice error={live.error} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {live.data.courts.map((b) => (
            <CourtCard key={b.court.id} board={b} nowIso={live.data.now} />
          ))}
        </div>
      )}
    </div>
  );
}
