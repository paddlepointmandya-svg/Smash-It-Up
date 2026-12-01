import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Download, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Notice,
  Pill,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from "../../design-system";
import { API_BASE, api } from "../../lib/api";
import {
  formatDay,
  formatPaise,
  rupeesToPaise,
  ymdIST,
} from "../../lib/format";
import {
  CATEGORIES,
  FIN,
  KEY,
  METHODS,
  type Summary,
  label,
  monthToDate,
  useExpenses,
  useOwed,
  useSummary,
} from "./data";

type Range = "today" | "week" | "month";

function rangeDates(which: Range): { start: string; end: string } {
  const end = ymdIST();
  if (which === "today") return { start: end, end };
  if (which === "month") return monthToDate();
  const d = new Date(`${end}T00:00:00+05:30`);
  d.setDate(d.getDate() - 6);
  return { start: d.toISOString().slice(0, 10), end };
}

/** The owner's money page: what came in, what went out, what's left, and what people still owe. */
export function MoneyPage() {
  const [which, setWhich] = useState<Range>("month");
  const { start, end } = rangeDates(which);
  const summary = useSummary(start, end);
  const s = summary.data;
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="display text-5xl">Money</h1>
          <p className="text-mist">
            {start === end
              ? formatDay(`${start}T00:00:00+05:30`)
              : `${formatDay(`${start}T00:00:00+05:30`)} – ${formatDay(`${end}T00:00:00+05:30`)}`}
          </p>
        </div>
        <a
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 font-semibold text-chalk hover:border-mist/60"
          href={`${API_BASE}${FIN}/export.csv?start=${start}&end=${end}`}
        >
          <Download className="size-4" aria-hidden /> Download for the
          accountant
        </a>
      </header>

      <Tabs
        label="Period"
        value={which}
        onChange={setWhich}
        options={[
          { value: "today", label: "Today" },
          { value: "week", label: "Last 7 days" },
          { value: "month", label: "This month" },
        ]}
      />

      {summary.isError ? <ErrorNotice error={summary.error} /> : null}
      {summary.isPending || !s ? (
        <Skeleton className="h-28" />
      ) : (
        <Headline s={s} />
      )}
      {s ? <Breakdowns s={s} /> : null}
      <Expenses start={start} end={end} />
      <Owed />
    </div>
  );
}

function Headline({ s }: { s: Summary }) {
  const net = s.net_paise;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm font-semibold text-mist">Money in</p>
        <p className="scoreboard text-3xl text-lime">
          {formatPaise(s.money_in_paise)}
        </p>
        <p className="text-xs text-fog">
          {s.bookings_count} court bookings in this period
        </p>
      </Card>
      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm font-semibold text-mist">Money out</p>
        <p className="scoreboard text-3xl text-chalk">
          {formatPaise(s.expenses_paise + s.refunds_out_paise)}
        </p>
        <p className="text-xs text-fog">
          {formatPaise(s.expenses_paise)} expenses ·{" "}
          {formatPaise(s.refunds_out_paise)} refunds
        </p>
      </Card>
      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm font-semibold text-mist">Left over</p>
        <p
          className={clsx(
            "scoreboard text-3xl",
            net < 0 ? "text-danger" : "text-electric",
          )}
        >
          {formatPaise(net)}
        </p>
        <p className="text-xs text-fog">In, minus refunds and expenses</p>
      </Card>
    </div>
  );
}

function Rows({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: Record<string, number>;
  empty: string;
}) {
  const entries = Object.entries(rows).filter(([, v]) => v !== 0);
  return (
    <Card className="flex flex-col gap-2 p-4">
      <h2 className="font-bold">{title}</h2>
      {entries.length === 0 ? (
        <p className="text-sm text-fog">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {entries
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => (
              <li key={k} className="flex justify-between gap-3 text-sm">
                <span className="text-mist">{label(k)}</span>
                <span className="font-semibold tabular-nums">
                  {formatPaise(v)}
                </span>
              </li>
            ))}
        </ul>
      )}
    </Card>
  );
}

function Breakdowns({ s }: { s: Summary }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Rows
          title="How they paid"
          rows={s.money_in_by_method}
          empty="Nothing collected yet."
        />
        <Rows
          title="What was sold"
          rows={s.sold_by_stream}
          empty="No sales yet."
        />
        <Rows
          title="What we spent on"
          rows={s.expenses_by_category}
          empty="No expenses recorded."
        />
      </div>
      {s.refunds_pending_paise > 0 || s.deposits_held_paise > 0 ? (
        <Notice tone="blue" title="Money that isn't ours">
          {s.refunds_pending_paise > 0
            ? `${formatPaise(s.refunds_pending_paise)} of refunds still to hand back. `
            : ""}
          {s.deposits_held_paise > 0
            ? `${formatPaise(s.deposits_held_paise)} of rental deposits held.`
            : ""}
        </Notice>
      ) : null}
    </>
  );
}

function Expenses({ start, end }: { start: string; end: string }) {
  const list = useExpenses(start, end);
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [spentOn, setSpentOn] = useState(ymdIST());
  const [category, setCategory] = useState("shuttles");
  const [method, setMethod] = useState("cash");
  const [amount, setAmount] = useState("");
  const [payee, setPayee] = useState("");
  const [note, setNote] = useState("");
  const [fromDrawer, setFromDrawer] = useState(true);
  const paise = rupeesToPaise(amount);
  const done = () => qc.invalidateQueries({ queryKey: KEY });

  const add = useMutation({
    mutationFn: () =>
      api(`${FIN}/expenses`, {
        method: "POST",
        audience: "staff",
        body: {
          spent_on: spentOn,
          category,
          method,
          amount_paise: paise,
          payee: payee.trim() || null,
          note: note.trim() || null,
          from_drawer: fromDrawer,
        },
      }),
    onSuccess: () => {
      toast({
        tone: "ok",
        title: "Recorded",
        body: `${formatPaise(paise ?? 0)} ${label(category)}`,
      });
      setAmount("");
      setPayee("");
      setNote("");
      setOpen(false);
      void done();
    },
  });
  const drop = useMutation({
    mutationFn: (v: { id: string; reason: string }) =>
      api(`${FIN}/expenses/${v.id}/void`, {
        method: "POST",
        audience: "staff",
        body: { reason: v.reason },
      }),
    onSuccess: () => void done(),
  });

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Expenses</h2>
        <Button
          variant={open ? "ghost" : "secondary"}
          onClick={() => setOpen(!open)}
        >
          <Plus className="size-4" aria-hidden />{" "}
          {open ? "Cancel" : "Add an expense"}
        </Button>
      </div>
      {open ? (
        <form
          className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (paise && !add.isPending) add.mutate();
          }}
        >
          <Field label="What for">
            {(p) => (
              <Select
                {...p}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {CATEGORIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Amount"
            error={
              amount && paise === null
                ? "Enter an amount like 900 or 900.50"
                : null
            }
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                placeholder="900"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </Field>
          <Field label="Paid by">
            {(p) => (
              <Select
                {...p}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
              >
                {METHODS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Date">
            {(p) => (
              <Input
                {...p}
                type="date"
                max={ymdIST()}
                value={spentOn}
                onChange={(e) => setSpentOn(e.target.value)}
              />
            )}
          </Field>
          <Field label="Paid to (optional)">
            {(p) => (
              <Input
                {...p}
                value={payee}
                onChange={(e) => setPayee(e.target.value)}
                maxLength={120}
              />
            )}
          </Field>
          <Field label="Note (optional)">
            {(p) => (
              <Input
                {...p}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
              />
            )}
          </Field>
          {method === "cash" ? (
            <label className="flex items-center gap-2 text-sm text-mist sm:col-span-2">
              <input
                type="checkbox"
                className="size-4 accent-lime"
                checked={fromDrawer}
                onChange={(e) => setFromDrawer(e.target.checked)}
              />
              Taken from the counter cash (untick if you paid from your own
              pocket)
            </label>
          ) : null}
          {add.isError ? (
            <div className="sm:col-span-2">
              <ErrorNotice error={add.error} />
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={!paise} loading={add.isPending}>
              Record {paise ? formatPaise(paise) : ""}
            </Button>
          </div>
        </form>
      ) : null}
      {drop.isError ? <ErrorNotice error={drop.error} /> : null}
      {list.isPending ? (
        <Skeleton className="h-16" />
      ) : list.data?.length === 0 ? (
        <p className="text-sm text-fog">Nothing recorded in this period.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {list.data?.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <div className="flex flex-col">
                <p className="font-semibold">
                  {formatPaise(e.amount_paise)}{" "}
                  <span className="font-normal text-mist">
                    · {label(e.category)}
                  </span>
                </p>
                <p className="text-xs text-fog">
                  {e.spent_on} · {label(e.method)}
                  {e.method === "cash" && !e.from_drawer ? " (own pocket)" : ""}
                  {e.payee ? ` · ${e.payee}` : ""}
                  {e.note ? ` · ${e.note}` : ""}
                </p>
              </div>
              <Button
                variant="ghost"
                disabled={drop.isPending}
                onClick={() => {
                  const reason = window.prompt(
                    "Why are you cancelling this entry?",
                  );
                  if (reason?.trim())
                    drop.mutate({ id: e.id, reason: reason.trim() });
                }}
              >
                <Trash2 className="size-4" aria-hidden /> Cancel
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Owed() {
  const list = useOwed();
  if (list.isPending) return <Skeleton className="h-16" />;
  if (!list.data?.length)
    return (
      <EmptyState title="Nobody owes us anything">
        Pay-later bookings and unpaid counter sales show up here.
      </EmptyState>
    );
  return (
    <Card className="flex flex-col gap-2 p-4">
      <h2 className="text-lg font-bold">Still to collect</h2>
      <ul className="flex flex-col divide-y divide-line">
        {list.data.map((o) => (
          <li
            key={o.sale_id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <div className="flex flex-col">
              <p className="font-semibold">
                {o.customer_name ?? "Walk-in"}
                {o.customer_phone ? (
                  <span className="font-normal text-mist">
                    {" "}
                    · {o.customer_phone}
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-fog">
                {o.booking_reference ?? o.number} · {o.channel} · paid{" "}
                {formatPaise(o.paid_paise)} of {formatPaise(o.total_paise)}
              </p>
            </div>
            <Pill tone="danger">{formatPaise(o.due_paise)} due</Pill>
          </li>
        ))}
      </ul>
      <p className="text-xs text-fog">
        Collect it on the booking itself, in Bookings or at Check-in.
      </p>
    </Card>
  );
}
