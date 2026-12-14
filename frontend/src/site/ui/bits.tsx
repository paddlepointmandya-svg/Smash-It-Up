import clsx from "clsx";
import { Check, Copy, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import { type CSSProperties, type ElementType, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { telLink, waLink } from "../../lib/contact";
import { track } from "../analytics";
import { DIRECTIONS_URL } from "../content";
import { phoneDisplay } from "../facts";
import { useCopy } from "../i18n";

/** True once the element has scrolled into view (and stays true). */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, shown };
}

/** Fades and lifts its content in the first time it scrolls into view; `mask` wipes media in from below instead. */
export function Reveal({
  as: Tag = "div",
  delay = 0,
  className,
  children,
  variant = "fade",
}: {
  as?: ElementType;
  delay?: number;
  className?: string;
  children: ReactNode;
  variant?: "fade" | "mask";
}) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag
      ref={ref}
      data-reveal={shown ? "in" : "out"}
      data-variant={variant}
      style={delay ? { transitionDelay: `${delay}ms` } : undefined}
      className={className}
    >
      {children}
    </Tag>
  );
}

export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={clsx("kicker", className)}>{children}</p>;
}

/**
 * Big editorial heading, one line per entry; `accent` paints one line lime, `outline` strokes one. Words rise out of
 * a mask one after another the first time the heading scrolls into view.
 */
export function DisplayTitle({
  lines,
  as: Tag = "h2",
  accent,
  outline,
  className,
  id,
}: {
  lines: readonly string[];
  as?: ElementType;
  accent?: number;
  outline?: number;
  className?: string;
  id?: string;
}) {
  const { ref, shown } = useSeen<HTMLElement>();
  let n = 0;
  return (
    <Tag ref={ref} id={id} className={clsx("display-xl", className)} data-words={shown ? "in" : "out"}>
      {lines.map((line, i) => (
        <span key={line} className={clsx("block", i === accent && "text-lime", i === outline && "text-stroke")}>
          {line.split(" ").map((word, j, all) => (
            <Fragment key={`${word}-${j}`}>
              <span className="word-mask">
                <span className="word" style={{ "--i": n++ } as CSSProperties}>
                  {word}
                </span>
              </span>
              {j < all.length - 1 ? " " : null}
            </Fragment>
          ))}
        </span>
      ))}
    </Tag>
  );
}

export function Marquee({ items, className }: { items: readonly string[]; className?: string }) {
  const row = (hidden: boolean) => (
    <div className="flex shrink-0 items-center" aria-hidden={hidden || undefined}>
      {items.map((item) => (
        <span key={item} className="flex items-center">
          <span className="display-xl px-6 text-3xl sm:text-4xl">{item}</span>
          <span className="size-2.5 rounded-full bg-night/70" />
        </span>
      ))}
    </div>
  );
  return (
    <div className={clsx("overflow-hidden", className)}>
      <div className="marquee">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

export function ContactActions({ phone, address, className }: { phone: string; address: readonly string[]; className?: string }) {
  const { t } = useCopy();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address.join(", "));
      setCopied(true);
      track("copy_address");
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      /* clipboard blocked: the address is on screen to copy by hand */
    }
  };
  const btn =
    "inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-sm font-semibold text-chalk transition hover:border-lime hover:text-lime";
  return (
    <div className={clsx("flex flex-wrap gap-2", className)}>
      <a
        className={clsx(btn, "border-lime bg-lime text-night hover:bg-lime-dim hover:text-night")}
        href={DIRECTIONS_URL}
        target="_blank"
        rel="noreferrer"
        onClick={() => track("directions_click")}
      >
        <Navigation className="size-4" aria-hidden /> {t.common.directions}
      </a>
      <a className={btn} href={telLink(phone)} onClick={() => track("call_click")}>
        <Phone className="size-4" aria-hidden /> {phoneDisplay(phone)}
      </a>
      <a
        className={btn}
        href={waLink(phone, t.common.waGreeting)}
        target="_blank"
        rel="noreferrer"
        onClick={() => track("whatsapp_click")}
      >
        <MessageCircle className="size-4" aria-hidden /> {t.common.whatsapp}
      </a>
      <button type="button" className={btn} onClick={copy}>
        {copied ? <Check className="size-4 text-lime" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        <span aria-live="polite">{copied ? t.common.copied : t.common.copyAddress}</span>
      </button>
    </div>
  );
}

export function AddressBlock({ lines, className }: { lines: readonly string[]; className?: string }) {
  return (
    <address className={clsx("flex gap-3 not-italic text-mist", className)}>
      <MapPin className="mt-1 size-5 shrink-0 text-lime" aria-hidden />
      <span>
        {lines.map((l) => (
          <span key={l} className="block">
            {l}
          </span>
        ))}
      </span>
    </address>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="flex flex-col gap-1 border-t border-line/70 pt-4">
      <span className="scoreboard text-5xl text-chalk sm:text-6xl">{value}</span>
      <span className="text-sm uppercase tracking-[0.14em] text-fog">{label}</span>
    </div>
  );
}

/** Page header used by every inner page: kicker, big title, intro, optional media behind. */
export function PageHero({
  kicker,
  title,
  body,
  media,
  children,
}: {
  kicker: string;
  title: readonly string[];
  body?: ReactNode;
  media?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="relative isolate overflow-hidden border-b border-line/40 bg-night pt-28 pb-14 sm:pt-36 sm:pb-20">
      {media ? (
        <div className="absolute inset-0 -z-10">
          {media}
          <div className="absolute inset-0 bg-gradient-to-t from-night via-night/80 to-night/40" />
        </div>
      ) : (
        <div className="hero-beams -z-10" aria-hidden />
      )}
      <div className="grain pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <Reveal>
          <Kicker>{kicker}</Kicker>
          <DisplayTitle as="h1" lines={title} accent={1} className="mt-4 text-[13vw] sm:text-7xl lg:text-8xl" />
          {body ? <div className="mt-6 max-w-2xl text-lg text-mist sm:text-xl">{body}</div> : null}
          {children}
        </Reveal>
      </div>
    </section>
  );
}

export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("mx-auto w-full max-w-7xl px-4 sm:px-6", className)}>{children}</div>;
}
