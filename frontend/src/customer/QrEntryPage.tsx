import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate, useParams } from "react-router";
import { ButtonLink, Notice, Spinner } from "../design-system";
import { api } from "../lib/api";
import { friendlyError } from "../lib/errors";
import type { QrResolve } from "../lib/types";

export function QrEntryPage() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const resolved = useQuery({
    queryKey: ["qr", code],
    queryFn: ({ signal }) => api<QrResolve>(`/public/qr/${encodeURIComponent(code)}`, { signal }),
    retry: false,
    staleTime: Infinity,
  });

  useEffect(() => {
    const qr = resolved.data;
    if (!qr) return;
    const q = `?qr=${encodeURIComponent(qr.code)}`;
    navigate(qr.kind === "court" && qr.court_slug ? `/book/${qr.court_slug}${q}` : `/book${q}`, { replace: true });
  }, [resolved.data, navigate]);

  if (resolved.isError) {
    const f = friendlyError(resolved.error);
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 pt-8">
        <Notice tone="warn" title={f.title}>
          {f.message} You can still book from the full schedule.
        </Notice>
        <ButtonLink to="/book">See all courts</ButtonLink>
      </div>
    );
  }
  return (
    <div className="flex justify-center pt-16">
      <Spinner label="Opening the court" />
    </div>
  );
}
