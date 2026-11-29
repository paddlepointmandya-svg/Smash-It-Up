import { type ClipboardEvent, type KeyboardEvent, useRef } from "react";

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  label?: string;
}

/** Six single-digit boxes; paste or SMS autofill fills all of them. */
export function OtpInput({ value, onChange, onComplete, length = 6, disabled, label = "One-time code" }: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");

  function commit(next: string) {
    const clean = next.replace(/\D/g, "").slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  }

  function handleInput(index: number, raw: string) {
    const incoming = raw.replace(/\D/g, "");
    if (incoming.length > 1) {
      // Autofill / paste into one box.
      const clean = commit(incoming);
      refs.current[Math.min(clean.length, length - 1)]?.focus();
      return;
    }
    const chars = digits.slice();
    chars[index] = incoming;
    const clean = commit(chars.join(""));
    if (incoming && index < length - 1) refs.current[index + 1]?.focus();
    if (!incoming && clean.length < index) refs.current[clean.length]?.focus();
  }

  function handleKey(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      const chars = digits.slice();
      chars[index - 1] = "";
      commit(chars.join(""));
      refs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === "ArrowLeft" && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < length - 1) {
      refs.current[index + 1]?.focus();
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text");
    if (!/\d/.test(text)) return;
    e.preventDefault();
    const clean = commit(text);
    refs.current[Math.min(clean.length, length - 1)]?.focus();
  }

  return (
    <fieldset className="flex gap-2" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-label={`Digit ${i + 1} of ${length}`}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          pattern="\d*"
          maxLength={i === 0 ? length : 1}
          value={digit}
          onChange={(e) => handleInput(i, e.target.value)}
          onKeyDown={(e) => handleKey(i, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
          className="scoreboard h-14 w-full min-w-0 rounded-xl border border-line bg-night text-center text-3xl text-chalk focus:border-lime focus:outline-none focus-visible:outline-none"
        />
      ))}
    </fieldset>
  );
}
