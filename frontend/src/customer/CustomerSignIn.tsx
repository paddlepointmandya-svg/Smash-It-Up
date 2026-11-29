import { useEffect, useState } from "react";
import { Button, ErrorNotice, Field, Input, Notice, OtpInput, PhoneInput, normalizeIndianPhone } from "../design-system";
import { requestOtp, verifyOtp } from "../lib/api";
import { friendlyError } from "../lib/errors";
import { formatCountdown } from "../lib/format";
import type { OtpRequestOut } from "../lib/types";

/** Phone → one-time code. Used before holding a slot and to open "My bookings". */
export function CustomerSignIn({ askName, onDone }: { askName: boolean; onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [challenge, setChallenge] = useState<OtpRequestOut | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const out = await requestOtp(normalizeIndianPhone(phone));
      setChallenge(out);
      setCode("");
      setCooldown(out.resend_after);
    } catch (e) {
      setError(e);
      const retry = friendlyError(e).retryAfter;
      if (retry) setCooldown(retry);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(value = code) {
    if (!challenge || value.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await verifyOtp(challenge.challenge_id, value, name.trim() || undefined);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!challenge) {
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void sendCode();
        }}
      >
        {askName ? (
          <Field label="Your name" hint="Shown to reception when you arrive.">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={120} />}
          </Field>
        ) : null}
        <Field label="Mobile number" hint="We'll send a 6-digit code to confirm it's you.">
          {(p) => <PhoneInput {...p} value={phone} onChange={setPhone} required />}
        </Field>
        <ErrorNotice error={error} />
        <Button type="submit" size="lg" loading={busy} disabled={phone.replace(/\D/g, "").length < 10 || cooldown > 0}>
          {cooldown > 0 ? `Send code in ${formatCountdown(cooldown)}` : "Send code"}
        </Button>
      </form>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void confirm();
      }}
    >
      <p className="text-mist">
        Enter the code sent to <span className="font-semibold text-chalk">{challenge.phone_masked}</span>.
      </p>
      {challenge.dev_code ? (
        <Notice tone="blue" title="Development mode">
          No SMS is sent in development. Your code is{" "}
          <button
            type="button"
            className="scoreboard text-lg text-electric underline decoration-dotted"
            onClick={() => {
              setCode(challenge.dev_code ?? "");
              void confirm(challenge.dev_code ?? "");
            }}
          >
            {challenge.dev_code}
          </button>
          .
        </Notice>
      ) : null}
      <OtpInput value={code} onChange={setCode} onComplete={(v) => void confirm(v)} disabled={busy} />
      <ErrorNotice error={error} />
      <Button type="submit" size="lg" loading={busy} disabled={code.length !== 6}>
        Verify and continue
      </Button>
      <div className="flex justify-between text-sm">
        <button type="button" className="text-mist underline-offset-4 hover:text-chalk hover:underline" onClick={() => setChallenge(null)}>
          Change number
        </button>
        <button
          type="button"
          className="text-mist underline-offset-4 hover:text-chalk hover:underline disabled:opacity-50"
          disabled={cooldown > 0 || busy}
          onClick={() => void sendCode()}
        >
          {cooldown > 0 ? `Resend in ${formatCountdown(cooldown)}` : "Resend code"}
        </button>
      </div>
    </form>
  );
}
