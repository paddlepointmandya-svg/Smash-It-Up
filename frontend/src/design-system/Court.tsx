import { clsx } from "clsx";
import { useEffect, useState } from "react";
import { formatCountdown, secondsUntil } from "../lib/format";

type CourtTone = "available" | "in_use" | "held" | "maintenance" | "closed";

const STROKE: Record<CourtTone, string> = {
  available: "var(--color-lime)",
  in_use: "var(--color-electric)",
  held: "var(--color-warn)",
  maintenance: "var(--color-warn)",
  closed: "var(--color-fog)",
};

export function toneFor(state: string): CourtTone {
  if (state === "available") return "available";
  if (state === "maintenance") return "maintenance";
  if (state === "closed") return "closed";
  if (state === "held") return "held";
  return "in_use";
}

/**
 * Top-down court drawn to real proportions. Pickleball and badminton share the same 13.4 m × 6.1 m outline, so
 * only the markings differ: pickleball has a 2.13 m non-volley zone each side of the net and no singles
 * sidelines; badminton has short-service lines 1.98 m from the net and long-service lines 0.76 m from the back.
 */
export function CourtGlyph({
  state,
  className,
  label,
  sport = "pickleball",
}: {
  state: string;
  className?: string;
  label?: string;
  sport?: string;
}) {
  const tone = toneFor(state);
  const stroke = STROKE[tone];
  const W = 61;
  const H = 134;
  const sx = 4.6; // singles sideline inset
  const net = H / 2;
  const short = 19.8;
  const back = 7.6;
  const kitchen = 21.3; // pickleball non-volley zone, 2.13 m from the net
  return (
    <svg
      viewBox={`-2 -2 ${W + 4} ${H + 4}`}
      className={clsx("h-auto", tone === "available" && "court-glow", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <pattern id={`hatch-${tone}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke={stroke} strokeWidth="1.2" opacity="0.35" />
        </pattern>
      </defs>
      <rect
        x="0"
        y="0"
        width={W}
        height={H}
        rx="1.5"
        fill={tone === "maintenance" ? `url(#hatch-${tone})` : tone === "available" ? "rgb(199 243 23 / 0.06)" : "rgb(45 140 255 / 0.05)"}
        stroke={stroke}
        strokeWidth="1.6"
      />
      <g stroke={stroke} strokeWidth="1" opacity={tone === "closed" ? 0.5 : 0.9} fill="none">
        {sport === "badminton" ? (
          <>
            <line x1={sx} y1="0" x2={sx} y2={H} />
            <line x1={W - sx} y1="0" x2={W - sx} y2={H} />
            <line x1="0" y1={back} x2={W} y2={back} />
            <line x1="0" y1={H - back} x2={W} y2={H - back} />
            <line x1="0" y1={net - short} x2={W} y2={net - short} />
            <line x1="0" y1={net + short} x2={W} y2={net + short} />
            <line x1={W / 2} y1="0" x2={W / 2} y2={net - short} />
            <line x1={W / 2} y1={net + short} x2={W / 2} y2={H} />
          </>
        ) : (
          <>
            <line x1="0" y1={net - kitchen} x2={W} y2={net - kitchen} />
            <line x1="0" y1={net + kitchen} x2={W} y2={net + kitchen} />
            <line x1={W / 2} y1="0" x2={W / 2} y2={net - kitchen} />
            <line x1={W / 2} y1={net + kitchen} x2={W / 2} y2={H} />
          </>
        )}
      </g>
      <line
        x1="-2"
        y1={net}
        x2={W + 2}
        y2={net}
        stroke={tone === "closed" ? "var(--color-fog)" : "var(--color-chalk)"}
        strokeWidth="2.2"
        strokeDasharray="1.5 1.5"
        className={tone === "available" ? "pulse-available" : undefined}
      />
    </svg>
  );
}

export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function Countdown({ until, onExpire, className }: { until: string; onExpire?: () => void; className?: string }) {
  const now = useNow(1000);
  const left = secondsUntil(until, now);
  useEffect(() => {
    if (left === 0) onExpire?.();
  }, [left, onExpire]);
  return (
    <span className={clsx("scoreboard tabular-nums", left < 60 && "text-warn", className)} role="timer" aria-live="off">
      {formatCountdown(left)}
    </span>
  );
}

export function Logo({ className, size = 44 }: { className?: string; size?: number }) {
  return (
    <img
      src="/brand/smash-it-up-logo-256.webp"
      srcSet="/brand/smash-it-up-logo-96.webp 96w, /brand/smash-it-up-logo-160.webp 160w, /brand/smash-it-up-logo-256.webp 256w"
      sizes={`${size}px`}
      alt="Smash It Up"
      width={size}
      height={size}
      className={clsx("select-none", className)}
      decoding="async"
    />
  );
}

export function KvsCredit({ className }: { className?: string }) {
  return (
    <p className={clsx("flex items-center gap-2 text-sm text-fog", className)}>
      <img src="/brand/kvs-ventures-logo-64.webp" alt="" width={22} height={22} loading="lazy" decoding="async" className="opacity-90" />
      <span>
        Operated by <span className="font-semibold text-[#7fb0e6]">KVS Ventures</span>
      </span>
    </p>
  );
}
