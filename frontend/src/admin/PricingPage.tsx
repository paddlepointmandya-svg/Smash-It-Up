import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { useState } from "react";
import {
  Button,
  Card,
  Dialog,
  ErrorNotice,
  Field,
  Input,
  Notice,
  Pill,
  Select,
  Skeleton,
  useToast,
} from "../design-system";
import { api, can, useSession } from "../lib/api";
import {
  WEEKDAYS,
  formatRate,
  minutesToClock,
  rupeesToPaise,
} from "../lib/format";
import { useCourts, usePricingRules } from "../lib/queries";
import type { PricingRule } from "../lib/types";

function toHHMM(minute: number): string {
  if (minute >= 1440) return "24:00";
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function fromHHMM(v: string): number {
  const [h = "0", m = "0"] = v.split(":");
  return Number(h) * 60 + Number(m);
}

function RuleDialog({
  rule,
  onClose,
}: {
  rule: PricingRule | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const courts = useCourts();
  const [name, setName] = useState(rule?.name ?? "");
  const [days, setDays] = useState<number[]>(
    rule?.days_of_week ?? [0, 1, 2, 3, 4],
  );
  const [from, setFrom] = useState(toHHMM(rule?.start_minute ?? 360));
  const [to, setTo] = useState(toHHMM(rule?.end_minute ?? 1380));
  const [rate, setRate] = useState(
    rule ? String(rule.rate_per_hour_paise / 100) : "",
  );
  const [priority, setPriority] = useState(String(rule?.priority ?? 0));
  const [courtId, setCourtId] = useState(rule?.court_id ?? "");
  const ratePaise = rupeesToPaise(rate);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        days_of_week: [...days].sort(),
        start_minute: fromHHMM(from),
        end_minute: to === "00:00" ? 1440 : fromHHMM(to),
        rate_per_hour_paise: ratePaise,
        priority: Number(priority) || 0,
        ...(rule ? {} : { court_id: courtId || null }),
      };
      return rule
        ? api<PricingRule>(`/admin/pricing-rules/${rule.id}`, {
            method: "PATCH",
            audience: "staff",
            body,
          })
        : api<PricingRule>("/admin/pricing-rules", {
            method: "POST",
            audience: "staff",
            body,
          });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["admin", "pricing"] });
      await qc.invalidateQueries({ queryKey: ["availability"] });
      toast({ tone: "ok", title: rule ? "Price updated" : "Price added" });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={rule ? `Edit ${rule.name}` : "Add a price"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            loading={save.isPending}
            disabled={!name.trim() || !days.length || !ratePaise}
            onClick={() => save.mutate()}
          >
            Save price
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" hint="Shown to players, e.g. Peak">
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
            />
          )}
        </Field>
        <Field label="Rate (₹ per hour)">
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          )}
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-semibold text-mist">
            Days
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d, i) => (
              <button
                key={d}
                type="button"
                aria-pressed={days.includes(i)}
                onClick={() =>
                  setDays((cur) =>
                    cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i],
                  )
                }
                className={clsx(
                  "min-h-10 w-12 rounded-lg border text-sm font-semibold",
                  days.includes(i)
                    ? "border-lime text-lime"
                    : "border-line text-fog",
                )}
              >
                {d}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label="From">
          {(p) => (
            <Input
              {...p}
              type="time"
              step={900}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </Field>
        <Field label="To" hint="00:00 means midnight">
          {(p) => (
            <Input
              {...p}
              type="time"
              step={900}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
        <Field label="Priority" hint="Higher wins when prices overlap">
          {(p) => (
            <Input
              {...p}
              type="number"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            />
          )}
        </Field>
        {!rule ? (
          <Field label="Applies to">
            {(p) => (
              <Select
                {...p}
                value={courtId}
                onChange={(e) => setCourtId(e.target.value)}
              >
                <option value="">All courts</option>
                {(courts.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
      </div>
      <div className="mt-3">
        <ErrorNotice error={save.error} />
      </div>
    </Dialog>
  );
}

export function PricingPage() {
  const session = useSession("staff");
  const canManage = can(session, "pricing.manage");
  const rules = usePricingRules();
  const courts = useCourts();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<PricingRule | "new" | null>(null);
  const setActive = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      on
        ? api<PricingRule>(`/admin/pricing-rules/${id}`, {
            method: "PATCH",
            audience: "staff",
            body: { is_active: true },
          })
        : api<PricingRule>(`/admin/pricing-rules/${id}`, {
            method: "DELETE",
            audience: "staff",
          }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });
  // Turning off the only live price makes every slot unbookable, so ask first.
  const [confirmOff, setConfirmOff] = useState<PricingRule | null>(null);
  const activeCount = rules.data?.filter((r) => r.is_active).length ?? 0;
  const turnOff = (r: PricingRule) =>
    activeCount <= 1
      ? setConfirmOff(r)
      : setActive.mutate({ id: r.id, on: false });
  const courtName = (id: string | null) =>
    id
      ? (courts.data?.find((c) => c.id === id)?.name ?? "One court")
      : "All courts";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Pricing</h1>
          <p className="text-mist">
            Prices include GST. Each 15 minutes is charged at the best matching
            price.
          </p>
        </div>
        {canManage ? (
          <Button onClick={() => setEditing("new")}>Add a price</Button>
        ) : null}
      </div>
      {rules.isPending ? (
        <Skeleton className="h-40" />
      ) : rules.isError ? (
        <ErrorNotice error={rules.error} />
      ) : (
        <>
          {activeCount === 0 ? (
            <Notice
              tone="danger"
              title="No price is switched on, so nobody can book"
            >
              Players and reception see every slot as unavailable. Press “Turn
              on” on a price below, or add a new one.
            </Notice>
          ) : null}
          <ul className="flex flex-col gap-2">
            {rules.data.map((r) => (
              <Card
                as="li"
                key={r.id}
                className={clsx(
                  "flex flex-wrap items-center justify-between gap-3 p-4",
                  !r.is_active && "opacity-60",
                )}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-lg font-bold">{r.name}</p>
                    {!r.is_active ? <Pill>Inactive</Pill> : null}
                    {r.priority ? (
                      <Pill tone="blue">Priority {r.priority}</Pill>
                    ) : null}
                  </div>
                  <p className="text-sm text-mist">
                    {r.days_of_week.map((d) => WEEKDAYS[d]).join(", ")} ·{" "}
                    {minutesToClock(r.start_minute)}–
                    {minutesToClock(r.end_minute)} · {courtName(r.court_id)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="scoreboard text-3xl text-lime">
                    {formatRate(r.rate_per_hour_paise)}
                  </span>
                  {canManage && r.is_active ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditing(r)}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => turnOff(r)}
                      >
                        Turn off
                      </Button>
                    </>
                  ) : canManage ? (
                    <Button
                      size="sm"
                      loading={setActive.isPending}
                      onClick={() => setActive.mutate({ id: r.id, on: true })}
                    >
                      Turn on
                    </Button>
                  ) : null}
                </div>
              </Card>
            ))}
          </ul>
        </>
      )}
      {setActive.isError ? <ErrorNotice error={setActive.error} /> : null}
      <Dialog
        open={!!confirmOff}
        onClose={() => setConfirmOff(null)}
        title="Turn off your only price?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOff(null)}>
              Keep it on
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (confirmOff)
                  setActive.mutate({ id: confirmOff.id, on: false });
                setConfirmOff(null);
              }}
            >
              Turn off anyway
            </Button>
          </>
        }
      >
        <p>
          “{confirmOff?.name}” is the only price switched on. Without it, no
          court can be booked, online or at the desk. To change the rate, use{" "}
          <strong>Edit</strong> instead.
        </p>
      </Dialog>
      {editing ? (
        <RuleDialog
          rule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
