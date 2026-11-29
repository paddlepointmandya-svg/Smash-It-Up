import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FACILITY_SLUG, api } from "./api";
import type {
  AdminBooking,
  AdminRefund,
  Availability,
  Block,
  Booking,
  BookingPolicy,
  CourtAdmin,
  CourtStatus,
  Customer,
  FacilityPublic,
  Live,
  Page,
  PricingRule,
  QrCodeRow,
} from "./types";

// --- public / customer -------------------------------------------------------------------------------
export function useFacility() {
  return useQuery({
    queryKey: ["facility", FACILITY_SLUG],
    queryFn: ({ signal }) => api<FacilityPublic>(`/public/facilities/${FACILITY_SLUG}`, { signal }),
    staleTime: 5 * 60_000,
  });
}

export function useCourtStatus() {
  return useQuery({
    queryKey: ["court-status", FACILITY_SLUG],
    queryFn: ({ signal }) => api<CourtStatus[]>(`/public/facilities/${FACILITY_SLUG}/court-status`, { signal }),
    refetchInterval: 30_000,
  });
}

export function useAvailability(date: string, duration: number, enabled = true) {
  return useQuery({
    queryKey: ["availability", FACILITY_SLUG, date, duration],
    queryFn: ({ signal }) =>
      api<Availability>(
        `/public/facilities/${FACILITY_SLUG}/availability?date=${date}&duration_minutes=${duration}`,
        { signal },
      ),
    enabled,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });
}

export function useMyBookings(scope: "upcoming" | "past", enabled: boolean) {
  return useQuery({
    queryKey: ["my-bookings", scope],
    queryFn: ({ signal }) => api<Booking[]>(`/me/bookings?scope=${scope}`, { audience: "customer", signal }),
    enabled,
  });
}

/** True once the payment outcome is final: confirmed, failed (held + unpaid) or a terminal status. */
export function paymentSettled(b: Pick<Booking, "status" | "payment_status">): boolean {
  if (b.status === "held") return b.payment_status === "unpaid";
  return true;
}

export function useMyBooking(id: string | undefined, poll: boolean) {
  return useQuery({
    queryKey: ["my-booking", id],
    queryFn: ({ signal }) => api<Booking>(`/me/bookings/${id}`, { audience: "customer", signal }),
    enabled: !!id,
    // v5: the callback receives the query; stop polling as soon as the outcome is final.
    refetchInterval: (query) => {
      if (!poll) return false;
      const data = query.state.data;
      return data && paymentSettled(data) ? false : 1_500;
    },
  });
}

// --- staff -------------------------------------------------------------------------------------------
const staff = { audience: "staff" as const };

export function useLive() {
  return useQuery({
    queryKey: ["admin", "live"],
    queryFn: ({ signal }) => api<Live>("/admin/live", { ...staff, signal }),
    refetchInterval: 10_000,
  });
}

export function useAdminAvailability(date: string, duration: number) {
  return useQuery({
    queryKey: ["admin", "availability", date, duration],
    queryFn: ({ signal }) =>
      api<Availability>(`/admin/availability?date=${date}&duration_minutes=${duration}`, { ...staff, signal }),
    refetchInterval: 15_000,
    placeholderData: keepPreviousData,
  });
}

export interface BookingFilters {
  date: string;
  status: string;
  q: string;
  offset: number;
}

export function useAdminBookings(f: BookingFilters) {
  const params = new URLSearchParams({ limit: "50", offset: String(f.offset) });
  if (f.date) params.set("date", f.date);
  if (f.status) params.set("status", f.status);
  if (f.q.trim()) params.set("q", f.q.trim());
  return useQuery({
    queryKey: ["admin", "bookings", f],
    queryFn: ({ signal }) => api<Page<AdminBooking>>(`/admin/bookings?${params.toString()}`, { ...staff, signal }),
    refetchInterval: 20_000,
    placeholderData: keepPreviousData,
  });
}

export function useAdminBooking(id: string | null) {
  return useQuery({
    queryKey: ["admin", "booking", id],
    queryFn: ({ signal }) => api<AdminBooking>(`/admin/bookings/${id}`, { ...staff, signal }),
    enabled: !!id,
  });
}

/** Counter refunds waiting to be handed back (GET /admin/refunds, default status=pending). */
export function useAdminRefunds(status: "pending" | "processed" | "failed" = "pending", enabled = true) {
  return useQuery({
    queryKey: ["admin", "refunds", status],
    queryFn: ({ signal }) => api<{ items: AdminRefund[] }>(`/admin/refunds?status=${status}`, { ...staff, signal }),
    enabled,
    refetchInterval: 30_000,
    select: (d) => d.items,
  });
}

export function useCustomerSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: ["admin", "customers", term],
    queryFn: ({ signal }) =>
      api<Page<Customer>>(`/admin/customers?limit=6&q=${encodeURIComponent(term)}`, { ...staff, signal }),
    enabled: term.replace(/\D/g, "").length >= 4 || term.length >= 3,
    staleTime: 10_000,
  });
}

export function useQrCodes() {
  return useQuery({
    queryKey: ["admin", "qr"],
    queryFn: ({ signal }) => api<QrCodeRow[]>("/admin/qr-codes", { ...staff, signal }),
  });
}

export function useCourts() {
  return useQuery({
    queryKey: ["admin", "courts"],
    queryFn: ({ signal }) => api<CourtAdmin[]>("/admin/courts", { ...staff, signal }),
  });
}

export function useBlocks(from: string, to: string) {
  return useQuery({
    queryKey: ["admin", "blocks", from, to],
    queryFn: ({ signal }) =>
      api<Block[]>(`/admin/court-blocks?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, {
        ...staff,
        signal,
      }),
  });
}

export function usePricingRules() {
  return useQuery({
    queryKey: ["admin", "pricing"],
    queryFn: ({ signal }) => api<PricingRule[]>("/admin/pricing-rules", { ...staff, signal }),
  });
}

export function usePolicy() {
  return useQuery({
    queryKey: ["admin", "policy"],
    queryFn: ({ signal }) => api<BookingPolicy>("/admin/settings/booking-policy", { ...staff, signal }),
  });
}
