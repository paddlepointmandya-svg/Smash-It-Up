import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

export const KEY = ["admin", "requests"];

export interface BookingRequest {
  id: string;
  reference: string;
  name: string;
  phone: string;
  court_id: string | null;
  court_name: string | null;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  quoted_price_paise: number | null;
  note: string | null;
  status: "new" | "contacted" | "booked" | "declined";
  staff_note: string | null;
  created_at: string;
  booking_reference: string | null;
  /** Open requests only: is the asked time still free right now? */
  slot_free: boolean | null;
}

export function useRequestCount(enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "count"],
    queryFn: ({ signal }) =>
      api<{ new: number }>("/admin/booking-requests/count", {
        audience: "staff",
        signal,
      }),
    enabled,
    refetchInterval: 30_000,
  });
}
