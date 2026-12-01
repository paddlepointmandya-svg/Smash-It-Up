import { clsx } from "clsx";
import { useState } from "react";
import { Card, Select, Skeleton } from "../design-system";
import {
  addDays,
  dayLabel,
  formatDay,
  formatTime,
  ymdIST,
} from "../lib/format";
import { useAvailability } from "../lib/queries";
import { REASON_LABEL } from "../lib/slots";

/** One day, every court, every hour: green = free, red = already booked. Lets the desk see before it promises a time. */
export function DayBoard({ initialDate }: { initialDate?: string }) {
  const today = ymdIST();
  const [date, setDate] = useState(initialDate ?? today);
  const av = useAvailability(date, 60);
  const days = Array.from({ length: 15 }, (_, i) => addDays(today, i));
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Courts on a day</h2>
        <Select
          aria-label="Day"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="!w-auto"
        >
          {days.map((d) => (
            <option key={d} value={d}>
              {dayLabel(d, today)} · {formatDay(d)}
            </option>
          ))}
        </Select>
      </div>
      {av.isPending ? (
        <Skeleton className="h-24" />
      ) : (
        av.data?.courts.map((ca) => (
          <div key={ca.court.id} className="flex flex-col gap-1.5">
            <p className="text-sm font-semibold text-mist">{ca.court.name}</p>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-9">
              {ca.slots
                .filter((s) => new Date(s.start_at).getMinutes() === 0)
                .map((s) => (
                  <span
                    key={s.start_at}
                    title={
                      s.available
                        ? "Free"
                        : (REASON_LABEL[s.reason ?? ""] ?? "Booked")
                    }
                    className={clsx(
                      "rounded-lg border px-1.5 py-1 text-center text-xs font-semibold",
                      s.available
                        ? "border-lime/50 text-lime"
                        : "border-danger/50 bg-danger/10 text-danger line-through",
                    )}
                  >
                    {formatTime(s.start_at)}
                  </span>
                ))}
            </div>
          </div>
        ))
      )}
      <p className="text-xs text-fog">Green = free · Red = booked or blocked</p>
    </Card>
  );
}
