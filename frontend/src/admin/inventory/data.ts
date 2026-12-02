import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  price_paise: number;
  cost_paise: number | null;
  gst_rate_bps: number;
  track_stock: boolean;
  stock_qty: number;
  reorder_level: number;
  is_active: boolean;
  low_stock: boolean;
}

export interface Movement {
  id: string;
  product_id: string;
  product_name: string;
  kind: string;
  quantity_delta: number;
  balance_after: number;
  unit_cost_paise: number | null;
  reason: string | null;
  created_at: string;
}

export interface SaleLine {
  kind: string;
  product_id: string | null;
  description: string;
  quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface CounterSale {
  id: string;
  number: string;
  status: string;
  created_at: string;
  customer_name: string | null;
  total_paise: number;
  paid_paise: number;
  refunded_paise: number;
  balance_due_paise: number;
  lines: SaleLine[];
  payments: {
    method: string;
    amount_paise: number;
    reference: string | null;
  }[];
  returnable: Record<string, number>;
}

export interface Asset {
  id: string;
  code: string;
  name: string;
  kind: string;
  rate_paise: number;
  deposit_paise: number;
  status: "available" | "rented" | "damaged" | "in_repair" | "retired";
  notes: string | null;
  for_rent: boolean;
  purchased_on: string | null;
  purchase_cost_paise: number | null;
  times_rented: number;
  rentals_since_service: number;
  last_service_at: string | null;
}

export interface AssetEvent {
  id: string;
  kind: string;
  status_after: string;
  cost_paise: number | null;
  note: string | null;
  created_at: string;
}

export interface Rental {
  id: string;
  asset: Asset;
  renter_name: string;
  status: string;
  fee_paise: number;
  extra_charge_paise: number;
  deposit_paise: number;
  deposit_status: string;
  deposit_method: string | null;
  out_at: string;
  due_at: string | null;
  overdue: boolean;
  sale_number: string;
  balance_due_paise: number;
  deposit_back_paise: number | null;
}

export interface Summary {
  equipment: { kind: string; status: string; count: number }[];
  damaged_this_month: number;
  repair_cost_this_month_paise: number;
  write_offs_this_month: {
    name: string;
    quantity: number;
    cost_paise: number;
  }[];
  low_stock: Product[];
  stock_value_paise: number;
  product_sales: {
    product_id: string;
    name: string;
    quantity: number;
    total_paise: number;
  }[];
  product_sales_paise: number;
  rental_sales_paise: number;
  rentals_out: number;
  rentals_overdue: number;
  deposits_held_paise: number;
  unpaid_sales: number;
}

const staff = { audience: "staff" as const };

export const useProducts = (includeInactive = false) =>
  useQuery({
    queryKey: ["admin", "inv", "products", includeInactive],
    queryFn: ({ signal }) =>
      api<Product[]>(`/admin/products?include_inactive=${includeInactive}`, {
        ...staff,
        signal,
      }),
  });

export const useMovements = (productId?: string) =>
  useQuery({
    queryKey: ["admin", "inv", "movements", productId ?? "all"],
    queryFn: ({ signal }) =>
      api<Movement[]>(
        `/admin/stock-movements?limit=60${productId ? `&product_id=${productId}` : ""}`,
        { ...staff, signal },
      ),
  });

export const useCounterSales = (day: string) =>
  useQuery({
    queryKey: ["admin", "inv", "sales", day],
    queryFn: ({ signal }) =>
      api<CounterSale[]>(`/admin/pos/sales?day=${day}`, { ...staff, signal }),
  });

export const useUnpaidSales = () =>
  useQuery({
    queryKey: ["admin", "inv", "sales", "unpaid"],
    queryFn: ({ signal }) =>
      api<CounterSale[]>(`/admin/pos/sales?unpaid=true`, { ...staff, signal }),
  });

export const useAssets = (includeRetired = false) =>
  useQuery({
    queryKey: ["admin", "inv", "assets", includeRetired],
    queryFn: ({ signal }) =>
      api<Asset[]>(`/admin/rental-assets?include_retired=${includeRetired}`, {
        ...staff,
        signal,
      }),
  });

export const useAssetHistory = (id: string) =>
  useQuery({
    queryKey: ["admin", "inv", "asset-history", id],
    queryFn: ({ signal }) =>
      api<AssetEvent[]>(`/admin/rental-assets/${id}/history`, {
        ...staff,
        signal,
      }),
  });

export const useOpenRentals = () =>
  useQuery({
    queryKey: ["admin", "inv", "rentals"],
    queryFn: ({ signal }) =>
      api<Rental[]>(`/admin/rentals`, { ...staff, signal }),
    refetchInterval: 60_000,
  });

export const useInventorySummary = (enabled = true) =>
  useQuery({
    queryKey: ["admin", "inv", "summary"],
    queryFn: ({ signal }) =>
      api<Summary>(`/admin/inventory/summary`, { ...staff, signal }),
    enabled,
  });

/** Everything inventory-related moves together: one sale changes stock, the summary and sales lists. */
export function useRefreshInventory() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["admin", "inv"] });
}

export const CATEGORY_LABEL: Record<string, string> = {
  shuttles: "Balls and shuttles",
  equipment: "Equipment",
  accessories: "Accessories",
  drinks: "Drinks",
  snacks: "Snacks",
  other: "Other",
};

export const KIND_LABEL: Record<string, string> = {
  paddle: "Paddles",
  racket: "Rackets",
  shoes: "Shoes",
  net: "Nets",
  machine: "Machines",
  other: "Other",
};

export const STATUS_LABEL: Record<Asset["status"], string> = {
  available: "In store room",
  rented: "Rented out",
  damaged: "Damaged",
  in_repair: "In repair",
  retired: "Retired",
};

export const STATUS_TONE: Record<
  Asset["status"],
  "ok" | "blue" | "danger" | "warn" | "muted"
> = {
  available: "ok",
  rented: "blue",
  damaged: "danger",
  in_repair: "warn",
  retired: "muted",
};

export const EVENT_LABEL: Record<string, string> = {
  added: "Added to register",
  damaged: "Reported damaged",
  lost: "Lost",
  sent_for_repair: "Sent for repair",
  repaired: "Repaired",
  restrung: "Restrung or re-gripped",
  retired: "Retired",
  back_in_service: "Back in service",
  note: "Note",
};

export const MOVEMENT_LABEL: Record<string, string> = {
  opening: "Opening stock",
  purchase: "Stock received",
  sale: "Sold",
  return: "Returned by customer",
  adjustment: "Adjusted",
  count: "Shelf count",
  damaged: "Written off",
};

/** After this many rentals since the last service, a paddle or racket is flagged for a check. */
export const SERVICE_AFTER_RENTALS = 25;

export const PAY_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
] as const;
