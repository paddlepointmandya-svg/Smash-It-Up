import { useMutation, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";
import { useState } from "react";
import {
  Button,
  Card,
  ErrorNotice,
  Field,
  Input,
  Notice,
  Pill,
  Skeleton,
  useToast,
} from "../../design-system";
import { api, can, useSession } from "../../lib/api";
import {
  formatDay,
  formatPaise,
  rupeesToPaise,
  ymdIST,
} from "../../lib/format";
import { FIN, KEY, useCash, useCloses } from "./data";

/** End of the night: count the drawer, compare it with what the system expected, write down any difference. */
export function DayClosePage() {
  const today = ymdIST();
  const qc = useQueryClient();
  const toast = useToast();
  const session = useSession("staff");
  const mayCorrect = can(session, "reports.view");
  const cash = useCash(today);
  const closes = useCloses();
  const [counted, setCounted] = useState("");
  const [float, setFloat] = useState("");
  const [note, setNote] = useState("");

  const countedPaise = rupeesToPaise(counted);
  const floatPaise = float ? rupeesToPaise(float) : 0;
  const expected =
    (cash.data?.expected_paise ?? 0) +
    (floatPaise ?? 0) -
    (cash.data?.opening_float_paise ?? 0);
  const difference = countedPaise === null ? null : countedPaise - expected;

  const close = useMutation({
    mutationFn: () =>
      api(`${FIN}/closes`, {
        method: "POST",
        audience: "staff",
        body: {
          business_date: today,
          counted_cash_paise: countedPaise,
          opening_float_paise: floatPaise ?? 0,
          note: note.trim() || null,
        },
      }),
    onSuccess: () => {
      toast({ tone: "ok", title: "Day closed", body: "The count is saved." });
      setCounted("");
      setNote("");
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });

  const recount = useMutation({
    mutationFn: (v: { day: string; counted: number; note: string }) =>
      api(`${FIN}/closes/${v.day}/recount`, {
        method: "POST",
        audience: "staff",
        body: { counted_cash_paise: v.counted, note: v.note },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });

  const done = cash.data?.closed;

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="display text-5xl">Close the day</h1>
        <p className="text-mist">{formatDay(`${today}T12:00:00+05:30`)}</p>
      </header>

      {cash.isError ? <ErrorNotice error={cash.error} /> : null}
      {cash.isPending || !cash.data ? (
        <Skeleton className="h-40" />
      ) : (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-lg font-bold">What the drawer should hold</h2>
          <ul className="flex flex-col gap-1 text-sm">
            <Line
              label="Cash float you started with"
              value={cash.data.opening_float_paise}
            />
            <Line label="Cash taken today" value={cash.data.collected_paise} />
            <Line label="Cash refunded" value={-cash.data.refunded_paise} />
            <Line
              label="Cash paid out of the drawer"
              value={-cash.data.expenses_paise}
            />
          </ul>
          <p className="flex justify-between border-t border-line pt-2 text-lg font-bold">
            <span>Expected in the drawer</span>
            <span className="scoreboard text-electric">
              {formatPaise(cash.data.expected_paise)}
            </span>
          </p>
          <p className="text-xs text-fog">
            Card and UPI money goes to the bank, so it isn't counted here. Cash
            you paid from your own pocket isn't either — untick the drawer box
            when you record that expense.
          </p>
        </Card>
      )}

      {done ? (
        <Notice tone="ok" title="Today is already closed">
          The count below is what was saved.
        </Notice>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (countedPaise !== null && !close.isPending) close.mutate();
          }}
        >
          <Field
            label="Cash float you started the day with"
            hint="Leave blank if you started with an empty drawer."
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                placeholder="0"
                value={float}
                onChange={(e) => setFloat(e.target.value)}
              />
            )}
          </Field>
          <Field
            label="Count the cash and type the total"
            error={
              counted && countedPaise === null
                ? "Enter an amount like 7500"
                : null
            }
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                placeholder="7500"
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
              />
            )}
          </Field>
          {difference !== null && countedPaise !== null ? (
            <p
              className={clsx(
                "rounded-xl border px-3 py-2 font-semibold",
                difference === 0
                  ? "border-lime/50 text-lime"
                  : "border-danger/50 bg-danger/10 text-danger",
              )}
            >
              {difference === 0
                ? "Matches exactly."
                : `${formatPaise(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than expected — add a note below.`}
            </p>
          ) : null}
          <Field
            label={difference ? "What happened? (required)" : "Note (optional)"}
          >
            {(p) => (
              <Input
                {...p}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={1000}
              />
            )}
          </Field>
          {close.isError ? <ErrorNotice error={close.error} /> : null}
          <Button
            type="submit"
            size="lg"
            disabled={countedPaise === null || (!!difference && !note.trim())}
            loading={close.isPending}
          >
            Save tonight's count
          </Button>
        </form>
      )}

      {recount.isError ? <ErrorNotice error={recount.error} /> : null}
      <Card className="flex flex-col gap-2 p-4">
        <h2 className="text-lg font-bold">Last few nights</h2>
        {closes.isPending ? (
          <Skeleton className="h-16" />
        ) : closes.data?.length === 0 ? (
          <p className="text-sm text-fog">No nights closed yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {closes.data?.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="flex flex-col">
                  <p className="font-semibold">
                    {c.business_date} · counted{" "}
                    {formatPaise(c.counted_cash_paise)}
                  </p>
                  <p className="text-xs text-fog">
                    expected {formatPaise(c.expected_cash_paise)}
                    {c.note ? ` · ${c.note}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={c.difference_paise === 0 ? "ok" : "danger"}>
                    {c.difference_paise === 0
                      ? "Matched"
                      : `${c.difference_paise > 0 ? "+" : "−"}${formatPaise(Math.abs(c.difference_paise))}`}
                  </Pill>
                  {mayCorrect ? (
                    <Button
                      variant="ghost"
                      disabled={recount.isPending}
                      onClick={() => {
                        const amount = window.prompt(
                          "Corrected cash total (₹)",
                          String(c.counted_cash_paise / 100),
                        );
                        const paise =
                          amount === null ? null : rupeesToPaise(amount);
                        if (paise === null) return;
                        const why = window.prompt("Why is it changing?");
                        if (why?.trim())
                          recount.mutate({
                            day: c.business_date,
                            counted: paise,
                            note: why.trim(),
                          });
                      }}
                    >
                      Correct
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <li className="flex justify-between gap-3">
      <span className="text-mist">{label}</span>
      <span className="tabular-nums">{formatPaise(value)}</span>
    </li>
  );
}
