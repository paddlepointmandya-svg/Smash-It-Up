import { clsx } from "clsx";
import { X } from "lucide-react";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";

/** Native <dialog> gives us a focus trap, Esc-to-close and inert background for free. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  variant = "center",
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "center" | "sheet";
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Unique per dialog: the booking drawer and its cancel/collect dialogs can be open at once.
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby={titleId}
      className={clsx(
        "m-0 max-h-[92dvh] w-full overflow-y-auto border border-line bg-court p-0 text-chalk shadow-2xl",
        variant === "sheet"
          ? "mt-auto max-w-none rounded-t-3xl sm:m-auto sm:max-w-lg sm:rounded-3xl"
          : clsx("m-auto rounded-3xl", wide ? "max-w-3xl" : "max-w-lg"),
      )}
    >
      {open ? (
        <div className="flex flex-col">
          <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-court px-5 py-4">
            <h2 id={titleId} className="text-lg font-bold">
              {title}
            </h2>
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-mist hover:bg-raised hover:text-chalk" aria-label="Close">
              <X className="size-5" aria-hidden />
            </button>
          </header>
          <div className="px-5 py-4">{children}</div>
          {footer ? <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}

// --- toasts --------------------------------------------------------------------------------------------
interface Toast {
  id: number;
  tone: "ok" | "danger" | "info";
  title: string;
  body?: string;
}

const ToastContext = createContext<(t: Omit<Toast, "id">) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={clsx(
              "rise-in pointer-events-auto w-full max-w-sm rounded-xl border bg-raised px-4 py-3 shadow-xl",
              t.tone === "ok" ? "border-ok/50" : t.tone === "danger" ? "border-danger/50" : "border-line",
            )}
          >
            <p className="font-semibold">{t.title}</p>
            {t.body ? <p className="text-sm text-mist">{t.body}</p> : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// --- tabs ----------------------------------------------------------------------------------------------
export function Tabs<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-xl border border-line bg-night p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={clsx(
            "min-h-10 flex-1 rounded-lg px-3 text-sm font-semibold transition-colors",
            o.value === value ? "bg-deep text-chalk" : "text-mist hover:text-chalk",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
