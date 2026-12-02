import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { useState } from "react";
import { Button, Card, Dialog, EmptyState, ErrorNotice, Field, Input, Select, Skeleton, Textarea, useToast } from "../design-system";
import { ApiError, api, can, useSession } from "../lib/api";
import { WEEKDAYS, addDays, formatDateTime, istInstant, minutesToClock, sportLabel, ymdIST } from "../lib/format";
import { useBlocks, useCourts } from "../lib/queries";
import type { Block, CourtAdmin, HoursWindow } from "../lib/types";

/** The sports this venue runs. Pickleball today; badminton courts are planned, and adding one is a setting. */
const SPORTS = ["pickleball", "badminton"] as const;

function hoursSummary(windows: HoursWindow[]): string {
  if (!windows.length) return "No opening hours set";
  const byDay = WEEKDAYS.map((_, d) =>
    windows
      .filter((w) => w.day_of_week === d)
      .map((w) => `${minutesToClock(w.open_minute)}–${minutesToClock(w.close_minute)}`)
      .join(", "),
  );
  const same = byDay.every((x) => x === byDay[0]);
  return same ? `Every day ${byDay[0] || "closed"}` : byDay.map((x, d) => `${WEEKDAYS[d]} ${x || "closed"}`).join(" · ");
}

function CourtRow({ court, canManage }: { court: CourtAdmin; canManage: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const hours = useQuery({
    queryKey: ["admin", "hours", court.id],
    queryFn: ({ signal }) => api<HoursWindow[]>(`/admin/courts/${court.id}/operating-hours`, { audience: "staff", signal }),
  });
  const patch = useMutation({
    mutationFn: (body: Partial<CourtAdmin>) => api<CourtAdmin>(`/admin/courts/${court.id}`, { method: "PATCH", audience: "staff", body }),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: ["admin", "courts"] });
      toast({ tone: "ok", title: `${c.name} updated` });
    },
  });
  return (
    <Card as="li" className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="scoreboard text-2xl">{court.name}</p>
        <p className="text-sm text-mist">
          {court.code} · {sportLabel(court.sport)} · {hours.data ? hoursSummary(hours.data) : "…"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <Select
            aria-label={`Sport on ${court.name}`}
            className="!w-auto"
            value={court.sport}
            disabled={patch.isPending}
            onChange={(e) => patch.mutate({ sport: e.target.value })}
          >
            {SPORTS.map((v) => (
              <option key={v} value={v}>
                {sportLabel(v)}
              </option>
            ))}
          </Select>
        ) : null}
        {(
          [
            ["is_active", "In service"],
            ["online_booking_enabled", "Online booking"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="switch"
            aria-checked={court[key]}
            disabled={!canManage || patch.isPending}
            onClick={() => patch.mutate({ [key]: !court[key] })}
            className={clsx(
              "min-h-10 rounded-full border px-3 text-sm font-semibold disabled:cursor-not-allowed",
              court[key] ? "border-lime/60 bg-lime/10 text-lime" : "border-line text-fog",
            )}
          >
            {label}: {court[key] ? "on" : "off"}
          </button>
        ))}
      </div>
      <ErrorNotice error={patch.error} />
    </Card>
  );
}

function BlockDialog({ courts, onClose }: { courts: CourtAdmin[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [courtId, setCourtId] = useState(courts[0]?.id ?? "");
  const [date, setDate] = useState(ymdIST());
  const [from, setFrom] = useState("06:00");
  const [to, setTo] = useState("08:00");
  const [reason, setReason] = useState("maintenance");
  const [note, setNote] = useState("");
  const create = useMutation({
    mutationFn: () =>
      api<Block>("/admin/court-blocks", {
        method: "POST",
        audience: "staff",
        body: { court_id: courtId, start_at: istInstant(date, from), end_at: istInstant(date, to), reason, note: note.trim() || null },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin"] });
      toast({ tone: "ok", title: "Court blocked" });
      onClose();
    },
  });
  const conflicts =
    create.error instanceof ApiError && create.error.code === "block_conflicts_with_bookings"
      ? ((create.error.details.bookings as { reference: string; status: string }[] | undefined) ?? [])
      : [];
  return (
    <Dialog
      open
      onClose={onClose}
      title="Block a court"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button loading={create.isPending} disabled={!courtId || from >= to} onClick={() => create.mutate()}>
            Block court
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Court" className="sm:col-span-2">
          {(p) => (
            <Select {...p} value={courtId} onChange={(e) => setCourtId(e.target.value)}>
              {courts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Date">{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Reason">
          {(p) => (
            <Select {...p} value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="maintenance">Maintenance</option>
              <option value="closure">Closure</option>
              <option value="event">Event</option>
              <option value="coaching">Coaching</option>
              <option value="other">Other</option>
            </Select>
          )}
        </Field>
        <Field label="From">{(p) => <Input {...p} type="time" step={900} value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="To" error={from >= to ? "End must be after start" : null}>
          {(p) => <Input {...p} type="time" step={900} value={to} onChange={(e) => setTo(e.target.value)} />}
        </Field>
        <Field label="Note (optional)" className="sm:col-span-2">
          {(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
        </Field>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        <ErrorNotice error={create.error} />
        {conflicts.length ? (
          <ul className="text-sm text-mist">
            {conflicts.map((c) => (
              <li key={c.reference}>
                {c.reference} ({c.status}) — move or cancel it in Bookings first.
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Dialog>
  );
}

export function CourtsPage() {
  const session = useSession("staff");
  const canManage = can(session, "courts.manage");
  const courts = useCourts();
  const today = ymdIST();
  const blocks = useBlocks(istInstant(today, "00:00"), istInstant(addDays(today, 30), "00:00"));
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const cancel = useMutation({
    mutationFn: (id: string) => api<Block>(`/admin/court-blocks/${id}/cancel`, { method: "POST", audience: "staff" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });
  const courtName = (id: string) => courts.data?.find((c) => c.id === id)?.name ?? "Court";

  return (
    <div className="flex flex-col gap-6">
      <h1 className="display text-5xl">Courts</h1>
      {courts.isPending ? (
        <Skeleton className="h-32" />
      ) : courts.isError ? (
        <ErrorNotice error={courts.error} />
      ) : (
        <ul className="flex flex-col gap-3">
          {courts.data.map((c) => (
            <CourtRow key={c.id} court={c} canManage={canManage} />
          ))}
        </ul>
      )}

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Maintenance and closures (next 30 days)</h2>
          {canManage ? <Button onClick={() => setCreating(true)}>Block a court</Button> : null}
        </div>
        {blocks.isPending ? (
          <Skeleton className="h-20" />
        ) : (blocks.data ?? []).length === 0 ? (
          <EmptyState title="No blocks scheduled">Courts are open for booking during all opening hours.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {(blocks.data ?? []).map((b) => (
              <Card as="li" key={b.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <p className="font-semibold">
                    {courtName(b.court_id)} · {b.reason}
                  </p>
                  <p className="text-sm text-mist">
                    {formatDateTime(b.start_at)} – {formatDateTime(b.end_at)}
                    {b.note ? ` · ${b.note}` : ""}
                  </p>
                </div>
                {canManage ? (
                  <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate(b.id)}>
                    Remove block
                  </Button>
                ) : null}
              </Card>
            ))}
          </ul>
        )}
      </section>
      {creating && courts.data ? <BlockDialog courts={courts.data} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}
