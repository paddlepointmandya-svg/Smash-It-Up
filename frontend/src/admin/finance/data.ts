import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { ymdIST } from "../../lib/format";

export const FIN = "/admin/finance";
export const KEY = ["admin", "finance"];

export interface Summary {
  start: string;
  end: string;
  money_in_paise: number;
  money_in_by_method: Record<string, number>;
  refunds_out_paise: number;
  refunds_out_by_method: Record<string, number>;
  refunds_pending_paise: number;
  expenses_paise: number;
  expenses_by_category: Record<string, number>;
  sold_paise: number;
  sold_by_stream: Record<string, number>;
  net_paise: number;
  bookings_count: number;
  owed_to_us_paise: number;
  deposits_held_paise: number;
}

export interface Owed {
  sale_id: string;
  number: string;
  created_at: string;
  channel: string;
  customer_name: string | null;
  customer_phone: string | null;
  booking_reference: string | null;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
}

export interface Expense {
  id: string;
  spent_on: string;
  category: string;
  method: string;
  amount_paise: number;
  payee: string | null;
  note: string | null;
  reference: string | null;
  from_drawer: boolean;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
}

export interface ExpectedCash {
  business_date: string;
  opening_float_paise: number;
  collected_paise: number;
  refunded_paise: number;
  expenses_paise: number;
  expected_paise: number;
  closed: boolean;
}

export interface DayClose {
  id: string;
  business_date: string;
  opening_float_paise: number;
  expected_cash_paise: number;
  counted_cash_paise: number;
  difference_paise: number;
  note: string | null;
  closed_at: string;
}

export const CATEGORIES = [
  ["rent", "Rent"],
  ["salary", "Salary"],
  ["electricity", "Electricity"],
  ["water", "Water"],
  ["internet", "Internet"],
  ["shuttles", "Balls and shuttles"],
  ["equipment", "Equipment"],
  ["maintenance", "Maintenance"],
  ["marketing", "Marketing"],
  ["fees", "Fees and charges"],
  ["other", "Something else"],
] as const;

export const METHODS = [
  ["cash", "Cash"],
  ["upi", "UPI"],
  ["card", "Card"],
  ["bank_transfer", "Bank transfer"],
  ["other", "Other"],
] as const;

export const LABEL: Record<string, string> = {
  ...Object.fromEntries(CATEGORIES),
  ...Object.fromEntries(METHODS),
  courts: "Court bookings",
  shop: "Shop",
  rentals: "Rentals",
  other: "Other",
  discounts: "Discounts",
  online: "Online",
  provider: "Back to the card or UPI",
};

export const label = (key: string) => LABEL[key] ?? key;

/** This month so far, in the venue's own dates. */
export function monthToDate(): { start: string; end: string } {
  const end = ymdIST();
  return { start: `${end.slice(0, 7)}-01`, end };
}

export function useSummary(start: string, end: string) {
  return useQuery({
    queryKey: [...KEY, "summary", start, end],
    queryFn: ({ signal }) =>
      api<Summary>(`${FIN}/summary?start=${start}&end=${end}`, {
        audience: "staff",
        signal,
      }),
  });
}

export function useOwed() {
  return useQuery({
    queryKey: [...KEY, "owed"],
    queryFn: ({ signal }) =>
      api<Owed[]>(`${FIN}/owed`, { audience: "staff", signal }),
  });
}

export function useExpenses(start: string, end: string) {
  return useQuery({
    queryKey: [...KEY, "expenses", start, end],
    queryFn: ({ signal }) =>
      api<Expense[]>(`${FIN}/expenses?start=${start}&end=${end}`, {
        audience: "staff",
        signal,
      }),
  });
}

export function useCash(day: string, enabled = true) {
  return useQuery({
    queryKey: [...KEY, "cash", day],
    queryFn: ({ signal }) =>
      api<ExpectedCash>(`${FIN}/cash?day=${day}`, {
        audience: "staff",
        signal,
      }),
    enabled,
  });
}

export function useCloses(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "closes"],
    queryFn: ({ signal }) =>
      api<DayClose[]>(`${FIN}/closes`, { audience: "staff", signal }),
    enabled,
  });
}
