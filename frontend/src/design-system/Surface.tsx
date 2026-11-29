import { clsx } from "clsx";
import { LoaderCircle } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";

export function Card({ className, as: Tag = "section", ...rest }: HTMLAttributes<HTMLElement> & { as?: "section" | "div" | "article" | "li" }) {
  return <Tag className={clsx("rounded-2xl border border-line/70 bg-court", className)} {...rest} />;
}

type Tone = "lime" | "blue" | "warn" | "danger" | "ok" | "muted";

const tones: Record<Tone, string> = {
  lime: "text-lime bg-lime/10 border-lime/40",
  blue: "text-electric bg-electric/10 border-electric/40",
  warn: "text-warn bg-warn/10 border-warn/40",
  danger: "text-danger bg-danger/10 border-danger/40",
  ok: "text-ok bg-ok/10 border-ok/40",
  muted: "text-mist bg-raised border-line",
};

export function Pill({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold", tones[tone], className)}>
      {children}
    </span>
  );
}

const BOOKING: Record<string, [Tone, string]> = {
  held: ["warn", "Awaiting payment"],
  confirmed: ["blue", "Confirmed"],
  checked_in: ["lime", "Checked in"],
  completed: ["muted", "Completed"],
  cancelled: ["danger", "Cancelled"],
  expired: ["muted", "Expired"],
  no_show: ["danger", "No-show"],
};

const PAYMENT: Record<string, [Tone, string]> = {
  paid: ["ok", "Paid"],
  pending: ["warn", "Payment pending"],
  unpaid: ["warn", "Unpaid"],
  partially_paid: ["warn", "Part paid"],
  refunded: ["muted", "Refunded"],
  partially_refunded: ["muted", "Part refunded"],
  waived: ["muted", "No charge"],
  // A refund is recorded but not yet handed back (counter cash/UPI) or not yet confirmed by the gateway.
  refund_pending: ["warn", "Refund pending"],
};

const REFUND: Record<string, [Tone, string]> = {
  pending: ["warn", "Refund pending"],
  processed: ["ok", "Refunded"],
  failed: ["danger", "Refund failed"],
};

const COURT: Record<string, [Tone, string]> = {
  available: ["lime", "Available"],
  in_use: ["blue", "In use"],
  booked: ["blue", "Booked"],
  in_play: ["blue", "In play"],
  held: ["warn", "On hold"],
  maintenance: ["warn", "Maintenance"],
  closed: ["muted", "Closed"],
};

const PILL_MAPS = { booking: BOOKING, payment: PAYMENT, refund: REFUND, court: COURT } as const;

export function StatusPill({ kind, value }: { kind: keyof typeof PILL_MAPS; value: string }) {
  const map = PILL_MAPS[kind];
  const [tone, label] = map[value] ?? (["muted", value] as [Tone, string]);
  return <Pill tone={tone}>{label}</Pill>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-xl bg-raised motion-reduce:animate-none", className)} aria-hidden />;
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-mist">
      <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-line p-6">
      <p className="text-lg font-semibold">{title}</p>
      {children ? <div className="text-mist">{children}</div> : null}
      {action}
    </div>
  );
}

export function Notice({ tone = "warn", title, children }: { tone?: Tone; title: string; children?: ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={clsx("rounded-xl border px-4 py-3", tones[tone])}>
      <p className="font-semibold">{title}</p>
      {children ? <div className="mt-0.5 text-sm text-chalk/85">{children}</div> : null}
    </div>
  );
}
