import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Phone } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Pill,
  Select,
  Skeleton,
  Tabs,
  buttonClass,
  useToast,
} from "../design-system";
import { digitsOf, waLink } from "../lib/contact";
import { DayBoard } from "./DayBoard";
import { type BookingRequest, KEY } from "./requests";
import { api } from "../lib/api";
import {
  durationLabel,
  formatDateTime,
  formatDay,
  formatPaise,
  formatRange,
} from "../lib/format";

type PayMethod = "cash" | "upi" | "card" | "pay_later";
type Filter = "open" | "booked" | "declined";

const STATUS_TONE = {
  new: "lime",
  contacted: "blue",
  booked: "ok",
  declined: "muted",
} as const;
const STATUS_LABEL = {
  new: "New",
  contacted: "Called",
  booked: "Booked",
  declined: "Declined",
} as const;

export function RequestsPage() {
  const [filter, setFilter] = useState<Filter>("open");
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: [...KEY, filter],
    queryFn: ({ signal }) =>
      api<BookingRequest[]>(`/admin/booking-requests?status=${filter}`, {
        audience: "staff",
        signal,
      }),
    refetchInterval: 20_000,
  });
  const done = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const book = useMutation({
    mutationFn: (v: {
      id: string;
      courtId: string | null;
      method: PayMethod;
    }) =>
      api<BookingRequest>(`/admin/booking-requests/${v.id}/book`, {
        method: "POST",
        audience: "staff",
        body: { court_id: v.courtId, payment_method: v.method },
      }),
    onSuccess: (r) => {
      toast({
        tone: "ok",
        title: "Booked",
        body: `${r.name} · reference ${r.booking_reference}`,
      });
      void done();
    },
    onError: () => void done(),
  });
  const mark = useMutation({
    mutationFn: (v: { id: string; status: "contacted" | "declined" }) =>
      api<BookingRequest>(`/admin/booking-requests/${v.id}/mark`, {
        method: "POST",
        audience: "staff",
        body: { status: v.status },
      }),
    onSuccess: () => void done(),
  });

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="display text-5xl">Requests</h1>
        <p className="text-mist">
          Players who asked for a time on the website. Call them, then press{" "}
          <b className="text-chalk">Book it</b>. Phone and offline orders go
          through Walk-in.
        </p>
      </header>
      <Tabs
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "open", label: "To handle" },
          { value: "booked", label: "Booked" },
          { value: "declined", label: "Declined" },
        ]}
      />
      <DayBoard />
      {list.isError ? <ErrorNotice error={list.error} /> : null}
      {book.isError ? <ErrorNotice error={book.error} /> : null}
      {mark.isError ? <ErrorNotice error={mark.error} /> : null}
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : list.data?.length === 0 ? (
        <EmptyState
          title={filter === "open" ? "Nothing waiting" : "Nothing here yet"}
        >
          {filter === "open"
            ? "New requests from the website show up here, and in the menu badge."
            : "Requests you handle appear here."}
        </EmptyState>
      ) : null}
      <ul className="flex flex-col gap-3">
        {list.data?.map((r) => (
          <li key={r.id}>
            <RequestCard
              r={r}
              busy={book.isPending || mark.isPending}
              onBook={(courtId, method) =>
                book.mutate({ id: r.id, courtId, method })
              }
              onMark={(status) => mark.mutate({ id: r.id, status })}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function RequestCard({
  r,
  busy,
  onBook,
  onMark,
}: {
  r: BookingRequest;
  busy: boolean;
  onBook: (courtId: string | null, method: PayMethod) => void;
  onMark: (s: "contacted" | "declined") => void;
}) {
  const open = r.status === "new" || r.status === "contacted";
  const [method, setMethod] = useState<PayMethod>("pay_later");
  const when = `${formatDay(r.start_at)}, ${formatRange(r.start_at, r.end_at)}`;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="text-lg font-semibold">
            {r.name} <span className="font-normal text-mist">· {r.phone}</span>
          </p>
          <p className="text-chalk">
            {when} · {durationLabel(r.duration_minutes)}
            {r.quoted_price_paise !== null
              ? ` · ${formatPaise(r.quoted_price_paise)}`
              : ""}
          </p>
          <p className="text-sm text-fog">
            {r.court_name ?? "Any court"} · asked {formatDateTime(r.created_at)}{" "}
            · {r.reference}
          </p>
          {r.note ? <p className="text-sm text-mist">“{r.note}”</p> : null}
          {r.booking_reference ? (
            <p className="text-sm text-lime">Booking {r.booking_reference}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && r.slot_free === false ? (
            <Pill tone="danger">Time taken</Pill>
          ) : null}
          <Pill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Pill>
        </div>
      </div>
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`tel:${r.phone}`}
            className={buttonClass("secondary", "md")}
            onClick={() => r.status === "new" && onMark("contacted")}
          >
            <Phone className="size-4" aria-hidden /> Call {digitsOf(r.phone)}
          </a>
          <a
            href={waLink(
              r.phone,
              `Hi ${r.name}, this is Smash It Up. Your request for ${when} is confirmed. See you at the court! Pay at the desk.`,
            )}
            className={buttonClass("ghost", "md")}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle className="size-4" aria-hidden /> WhatsApp
          </a>
          <span className="grow" />
          <Select
            aria-label="Payment"
            value={method}
            onChange={(e) => setMethod(e.target.value as PayMethod)}
            className="!w-auto"
          >
            <option value="pay_later">Pay later</option>
            <option value="cash">Paid · Cash</option>
            <option value="upi">Paid · UPI</option>
            <option value="card">Paid · Card</option>
          </Select>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => onMark("declined")}
          >
            Decline
          </Button>
          <Button
            disabled={busy || r.slot_free === false}
            onClick={() => onBook(null, method)}
          >
            Book it
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
