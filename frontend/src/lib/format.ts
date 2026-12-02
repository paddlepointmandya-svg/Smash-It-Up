// Formatting helpers. Money arrives as integer paise; we only divide for display.
export const TZ = "Asia/Kolkata";

const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inrExact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

export function formatPaise(paise: number): string {
  if (!Number.isFinite(paise)) return "—";
  return paise % 100 === 0 ? inrWhole.format(paise / 100) : inrExact.format(paise / 100);
}

/** ₹/hour for pricing tables. */
export function formatRate(ratePerHourPaise: number): string {
  return `${formatPaise(ratePerHourPaise)}/hr`;
}

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const longDayFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: TZ,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const ymdFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function formatTime(iso: string): string {
  // ICU versions differ: "6:00 pm", "6:00 p.m." or a narrow no-break space before "PM". Normalise to "6:00 PM".
  return timeFmt
    .format(new Date(iso))
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\s*([ap])\.?\s?m\.?$/i, (_m, p: string) => ` ${p.toUpperCase()}M`);
}

/** Split "6:00 PM" into numerals + period for scoreboard styling. */
export function timeParts(iso: string): { hm: string; period: string } {
  const [hm = "", period = ""] = formatTime(iso).split(" ");
  return { hm, period };
}

export function formatRange(startIso: string, endIso: string): string {
  const a = timeParts(startIso);
  const b = timeParts(endIso);
  return a.period === b.period ? `${a.hm}–${b.hm} ${b.period}` : `${a.hm} ${a.period}–${b.hm} ${b.period}`;
}

export function formatDay(isoOrYmd: string): string {
  return dayFmt.format(toDate(isoOrYmd));
}

export function formatDayLong(isoOrYmd: string): string {
  return longDayFmt.format(toDate(isoOrYmd));
}

export function formatDateTime(iso: string): string {
  return `${formatDay(iso)}, ${formatTime(iso)}`;
}

/** Minutes since midnight in IST (0–1439) — used to draw day timelines. */
export function minuteOfDayIST(iso: string): number {
  const [h = "0", m = "0"] = hourFmt.format(new Date(iso)).split(":");
  return Number(h) * 60 + Number(m);
}

/** 24h "18:30" in IST — used for <input type="time"> style values. */
export function hhmmIST(iso: string): string {
  return hourFmt.format(new Date(iso));
}

function toDate(isoOrYmd: string): Date {
  // Treat bare dates as noon IST so the calendar day never shifts across timezones.
  return /^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd) ? new Date(`${isoOrYmd}T12:00:00+05:30`) : new Date(isoOrYmd);
}

export function ymdIST(date: Date = new Date()): string {
  return ymdFmt.format(date);
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return "Today";
  if (ymd === addDays(today, 1)) return "Tomorrow";
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "short" }).format(toDate(ymd));
}

export function dayNumber(ymd: string): string {
  return String(Number(ymd.slice(8, 10)));
}

export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

export function minutesToClock(minuteOfDay: number): string {
  if (minuteOfDay === 1440) return "midnight";
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** Build an ISO instant in IST from a YYYY-MM-DD date and "HH:MM". */
export function istInstant(ymd: string, hhmm: string): string {
  return `${ymd}T${hhmm}:00+05:30`;
}

export function secondsUntil(iso: string, now: number = Date.now()): number {
  return Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function rupeesToPaise(input: string): number | null {
  const cleaned = input.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** Sports are data (`courts.sport`), so labels are derived, never hard-coded in copy. */
export const SPORT_LABEL: Record<string, string> = {
  pickleball: "Pickleball",
  badminton: "Badminton",
};

export const sportLabel = (sport: string) =>
  SPORT_LABEL[sport] ?? sport.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Court names in older data carry the sport ("Badminton Court 1"); show just the court. */
export const courtLabel = (name: string) => name.replace(/^(badminton|pickleball)\s+/i, "");

/** "Two pickleball courts" when they all share a sport, otherwise a neutral count. */
export function courtsLine(courts: { sport: string }[]): string {
  const n = courts.length;
  const count = n === 1 ? "One" : n === 2 ? "Two" : String(n);
  const sports = [...new Set(courts.map((c) => c.sport))];
  const word = n === 1 ? "court" : "courts";
  const only = sports.length === 1 ? sports[0] : undefined;
  return only ? `${count} ${sportLabel(only).toLowerCase()} ${word}` : `${count} ${word}`;
}
