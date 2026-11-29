// The player's chosen slot survives the OTP step and page reloads (sessionStorage, this tab only).
import { newIdempotencyKey } from "./api";

export interface BookingSelection {
  courtId: string;
  courtName: string;
  courtSlug: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  pricePaise: number;
  labels: string[];
  qrCode: string | null;
  /** One key per booking intent: retries of the same submission replay instead of double-booking. */
  idempotencyKey: string;
}

export interface PendingCheckout {
  bookingId: string;
  orderId: string;
  amountPaise: number;
  holdExpiresAt: string | null;
}

const SELECTION_KEY = "siu.selection";
const CHECKOUT_KEY = "siu.checkout";

function read<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode — selection simply won't persist */
  }
}

export function saveSelection(selection: Omit<BookingSelection, "idempotencyKey">): BookingSelection {
  const full = { ...selection, idempotencyKey: newIdempotencyKey() };
  write(SELECTION_KEY, full);
  return full;
}

export const loadSelection = () => read<BookingSelection>(SELECTION_KEY);
export const clearSelection = () => write(SELECTION_KEY, null);
export const savePendingCheckout = (c: PendingCheckout) => write(CHECKOUT_KEY, c);
export const loadPendingCheckout = () => read<PendingCheckout>(CHECKOUT_KEY);
export const clearPendingCheckout = () => write(CHECKOUT_KEY, null);

/** "/pay/mock/order_x" from the absolute checkout URL the API returns. */
export function localPath(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return `${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

/** Local path of the gateway checkout page with our booking id attached. */
export function checkoutPath(url: string, bookingId: string): string {
  const path = localPath(url);
  return `${path}${path.includes("?") ? "&" : "?"}booking=${encodeURIComponent(bookingId)}`;
}
