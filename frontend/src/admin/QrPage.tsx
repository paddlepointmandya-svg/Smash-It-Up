import { Download, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Card, ErrorNotice, Pill, Skeleton } from "../design-system";
import { apiBlobUrl, request } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useQrCodes } from "../lib/queries";
import type { QrCodeRow } from "../lib/types";

function useQrImage(id: string) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    void apiBlobUrl(`/admin/qr-codes/${id}/image?format=svg&scale=10`, "staff").then((u) => {
      url = u;
      if (alive) setSrc(u);
      else URL.revokeObjectURL(u);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return src;
}

async function download(code: QrCodeRow, format: "svg" | "png") {
  const res = await request(`/admin/qr-codes/${code.id}/image?format=${format}&scale=${format === "png" ? 24 : 12}`, { audience: "staff" });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `smash-it-up-${code.kind}-${code.code}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

function QrCard({ code }: { code: QrCodeRow }) {
  const src = useQrImage(code.id);
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold">{code.label}</p>
          <p className="break-all text-sm text-mist">{shortUrl(code.url)}</p>
        </div>
        <Pill tone={code.kind === "court" ? "blue" : "lime"}>{code.kind === "court" ? "Court" : "Facility"}</Pill>
      </div>
      <div className="mx-auto w-44 rounded-xl bg-white p-2">{src ? <img src={src} alt={`QR code for ${code.label}`} className="w-full" /> : <Skeleton className="aspect-square" />}</div>
      <p className="text-sm text-fog">
        {code.scan_count} scan{code.scan_count === 1 ? "" : "s"}
        {code.last_scanned_at ? ` · last ${formatDateTime(code.last_scanned_at)}` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => void download(code, "svg")}>
          SVG
        </Button>
        <Button size="sm" variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => void download(code, "png")}>
          PNG
        </Button>
      </div>
    </Card>
  );
}

function PrintSheet({ codes }: { codes: QrCodeRow[] }) {
  return (
    <div className="hidden print:block">
      {codes.map((c) => (
        <PrintPoster key={c.id} code={c} />
      ))}
    </div>
  );
}

function PrintPoster({ code }: { code: QrCodeRow }) {
  const src = useQrImage(code.id);
  return (
    <section className="flex h-[260mm] break-after-page flex-col items-center justify-center gap-6 text-center text-black">
      {/* Original artwork (black square) prints reliably on white paper; the glow variant would wash out. */}
      <img src="/brand/smash-it-up-logo-original.jpg" alt="Smash It Up" className="w-[60mm] rounded-2xl" />
      <h2 className="display text-6xl">{code.label.split(" — ")[0]}</h2>
      {src ? <img src={src} alt="" className="w-[110mm]" /> : null}
      <p className="text-3xl font-bold">Scan to book</p>
      <p className="font-mono text-xl">{shortUrl(code.url)}</p>
      <p className="max-w-[140mm] text-base">Only pay on this website. If the address under the code doesn't match, tell reception.</p>
    </section>
  );
}

export function QrPage() {
  const codes = useQrCodes();
  const active = (codes.data ?? []).filter((c) => c.is_active);
  const retired = (codes.data ?? []).filter((c) => !c.is_active);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="display text-5xl">QR codes</h1>
          <p className="text-mist">
            Stick one code on each court and one at the entrance. These codes never change, so print them once. If a sticker is
            damaged, print the same code again.
          </p>
        </div>
        <Button icon={<Printer className="size-5" aria-hidden />} onClick={() => window.print()} disabled={!active.length}>
          Print posters
        </Button>
      </div>
      {codes.isPending ? (
        <Skeleton className="h-64" />
      ) : codes.isError ? (
        <ErrorNotice error={codes.error} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 no-print">
            {active.map((c) => (
              <QrCard key={c.id} code={c} />
            ))}
          </div>
          {retired.length ? (
            <details className="no-print">
              <summary className="cursor-pointer text-mist">Old codes that no longer work ({retired.length})</summary>
              <ul className="mt-2 flex flex-col gap-1 text-sm text-fog">
                {retired.map((c) => (
                  <li key={c.id}>
                    {c.label} · {shortUrl(c.url)} · {c.scan_count} scans
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <PrintSheet codes={active} />
        </>
      )}
    </div>
  );
}
