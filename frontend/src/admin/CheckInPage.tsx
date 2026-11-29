import { useMutation } from "@tanstack/react-query";
import { Camera, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Card, ErrorNotice, Field, Input, Notice, StatusPill } from "../design-system";
import { api } from "../lib/api";
import { errorCode, friendlyError } from "../lib/errors";
import { formatPaise, formatRange } from "../lib/format";
import type { AdminBooking, Page } from "../lib/types";
import { CollectPaymentDialog, useInvalidateDesk } from "./actions";

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

function barcodeDetector(): Detector | null {
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  return Ctor ? new Ctor({ formats: ["qr_code"] }) : null;
}

export function CheckInPage() {
  const [payload, setPayload] = useState("");
  const [scanning, setScanning] = useState(false);
  const [needsPayment, setNeedsPayment] = useState<AdminBooking | null>(null);
  const [collecting, setCollecting] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const invalidate = useInvalidateDesk();
  const supported = typeof window !== "undefined" && "BarcodeDetector" in window;

  const checkIn = useMutation({
    mutationFn: (value: string) => api<AdminBooking>("/admin/check-in/scan", { method: "POST", audience: "staff", body: { payload: value } }),
    onSuccess: async () => {
      setNeedsPayment(null);
      setPayload("");
      await invalidate();
    },
    onError: async (e, value) => {
      if (errorCode(e) === "payment_required") {
        const ref = value.match(/SIU-?[0-9A-Za-z]{6}/i)?.[0] ?? value;
        const found = await api<Page<AdminBooking>>(`/admin/bookings?q=${encodeURIComponent(ref)}&limit=1`, { audience: "staff" });
        setNeedsPayment(found.items[0] ?? null);
      }
    },
  });

  // Camera scanning (only after the user taps "Scan"; stops on unmount or first read).
  useEffect(() => {
    if (!scanning) return;
    const detector = barcodeDetector();
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        timer = setInterval(async () => {
          if (!detector || !videoRef.current) return;
          const codes = await detector.detect(videoRef.current).catch(() => []);
          const value = codes[0]?.rawValue;
          if (value) {
            setScanning(false);
            setPayload(value);
            checkIn.mutate(value);
          }
        }, 350);
      } catch {
        setScanning(false);
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  const done = checkIn.data;
  const windowClosed = errorCode(checkIn.error) === "checkin_window_closed" ? friendlyError(checkIn.error) : null;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <h1 className="display text-5xl">Check-in</h1>
      <Card className="flex flex-col gap-4 p-5">
        {supported ? (
          scanning ? (
            <div className="flex flex-col gap-3">
              <video ref={videoRef} className="aspect-square w-full rounded-xl bg-night object-cover" muted playsInline />
              <Button variant="secondary" onClick={() => setScanning(false)}>
                Stop camera
              </Button>
            </div>
          ) : (
            <Button size="lg" icon={<Camera className="size-5" aria-hidden />} onClick={() => setScanning(true)}>
              Scan booking QR
            </Button>
          )
        ) : (
          <p className="text-sm text-fog">Camera scanning isn't supported on this browser. Type the reference instead.</p>
        )}
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (payload.trim()) checkIn.mutate(payload.trim());
          }}
        >
          <Field label="Booking reference" hint="Letters O/I/L are read as 0/1, so typos still match.">
            {(p) => (
              <Input
                {...p}
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
                placeholder="SIU-7K4Q9M"
                className="scoreboard text-2xl uppercase tracking-wider"
                autoCapitalize="characters"
                autoComplete="off"
              />
            )}
          </Field>
          <Button type="submit" size="lg" variant="secondary" loading={checkIn.isPending} disabled={payload.trim().length < 6}>
            Check in
          </Button>
        </form>
      </Card>

      {done ? (
        <Card className="rise-in flex flex-col gap-2 border-lime/50 p-5" aria-live="polite">
          <div className="flex items-center gap-2">
            <CircleCheck className="size-7 text-lime" aria-hidden />
            <p className="display text-3xl">Checked in</p>
          </div>
          <p className="text-lg font-semibold">{done.customer_name ?? "Walk-in guest"}</p>
          <p className="text-mist">
            {done.court.name} · {formatRange(done.start_at, done.end_at)} · {done.reference}
          </p>
          <StatusPill kind="payment" value={done.payment_status} />
        </Card>
      ) : null}

      {windowClosed ? (
        <Notice tone="warn" title={windowClosed.title}>
          {windowClosed.message}
        </Notice>
      ) : checkIn.error && errorCode(checkIn.error) !== "payment_required" ? (
        <ErrorNotice error={checkIn.error} />
      ) : null}

      {needsPayment ? (
        <Notice tone="warn" title={`Collect ${formatPaise(needsPayment.balance_paise)} first`}>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span>
              {needsPayment.customer_name ?? "Walk-in guest"} · {needsPayment.reference}
            </span>
            <Button size="sm" onClick={() => setCollecting(true)}>
              Collect payment
            </Button>
          </div>
        </Notice>
      ) : null}
      {collecting && needsPayment ? (
        <CollectPaymentDialog
          target={needsPayment}
          onClose={() => setCollecting(false)}
          onPaid={() => checkIn.mutate(needsPayment.reference)}
        />
      ) : null}
    </div>
  );
}
