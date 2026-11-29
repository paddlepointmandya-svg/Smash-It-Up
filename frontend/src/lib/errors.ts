import { ApiError } from "./api";
import { formatCountdown, formatDateTime, formatTime } from "./format";

export interface FriendlyError {
  title: string;
  message: string;
  retryAfter?: number;
  code: string;
}

const COPY: Record<string, { title: string; message?: string }> = {
  slot_unavailable: { title: "That slot was just taken", message: "We refreshed the times. Pick another slot." },
  hold_limit_reached: {
    title: "You have bookings waiting for payment",
    message: "Finish paying for them or let them expire, then book again.",
  },
  hold_expired: { title: "Your hold expired", message: "Unpaid holds are released automatically. Pick a time again." },
  change_window_closed: { title: "Too close to start time", message: "Online changes have closed. Please call reception." },
  price_change_requires_staff: { title: "Price would change", message: "Reception can move this booking for you." },
  otp_invalid: { title: "That code is incorrect" },
  otp_expired: { title: "That code has expired", message: "Request a new code." },
  otp_locked: { title: "Too many wrong attempts", message: "Request a new code." },
  otp_rate_limited: { title: "Too many codes requested" },
  invalid_phone: { title: "Check the mobile number", message: "Enter a 10-digit mobile number." },
  payment_required: { title: "Payment pending", message: "Collect the balance before checking in." },
  checkin_window_closed: { title: "Check-in isn't open", message: "Check-in opens shortly before the start time." },
  invalid_state_transition: { title: "This booking can't be changed that way" },
  forbidden: { title: "Your role can't do that", message: "Ask a manager or the owner." },
  staff_only: { title: "Staff access only" },
  invalid_credentials: { title: "Incorrect email or password" },
  account_locked: { title: "Account locked for 15 minutes", message: "Too many failed attempts." },
  outside_operating_hours: { title: "Outside opening hours" },
  in_the_past: { title: "That time has passed", message: "Pick a later slot." },
  too_far_in_advance: { title: "Too far ahead" },
  invalid_duration: { title: "That duration isn't offered" },
  invalid_slot_alignment: { title: "Pick a listed start time" },
  no_price_configured: { title: "No price set for that time", message: "Reception can help." },
  court_unavailable: { title: "This court isn't bookable online right now" },
  customer_blocked: { title: "Online booking unavailable", message: "Please contact reception." },
  block_conflicts_with_bookings: { title: "Bookings exist in that window", message: "Move or cancel them first." },
  block_overlaps_block: { title: "Another block already covers that time" },
  overpayment: { title: "Amount is more than the balance due" },
  nothing_to_pay: { title: "Nothing left to pay" },
  refund_not_found: { title: "Refund not found", message: "It may have been removed. Refresh the booking." },
  refund_not_settleable: {
    title: "This refund can't be settled here",
    message: "It is already settled, or it goes back through the online payment gateway.",
  },
  qr_inactive: { title: "This QR code is no longer active", message: "Please ask reception for the current code." },
  booking_not_found: { title: "Booking not found" },
  network_error: { title: "Can't reach Smash It Up", message: "Check your connection and try again." },
  session_invalid: { title: "Please sign in again" },
  token_expired: { title: "Please sign in again" },
  idempotency_conflict: { title: "That request changed", message: "Start the booking again." },
  weak_password: { title: "Choose a stronger password" },
  last_owner: { title: "At least one owner is required" },
  validation_error: { title: "Some details need fixing" },
};

export function friendlyError(error: unknown): FriendlyError {
  if (error instanceof ApiError) {
    const copy = COPY[error.code];
    let message = copy?.message ?? error.message;
    const retryAfter = typeof error.details.retry_after === "number" ? error.details.retry_after : undefined;
    if (error.code === "otp_invalid" && typeof error.details.attempts_remaining === "number") {
      const n = error.details.attempts_remaining;
      message = `${n} ${n === 1 ? "attempt" : "attempts"} left.`;
    }
    if (error.code === "otp_rate_limited" && retryAfter) {
      message = `Try again in ${formatCountdown(retryAfter)}.`;
    }
    if (error.code === "checkin_window_closed") {
      const opensAt = typeof error.details.opens_at === "string" ? error.details.opens_at : null;
      const endsAt = typeof error.details.ends_at === "string" ? error.details.ends_at : null;
      const now = Date.now();
      if (endsAt && new Date(endsAt).getTime() <= now) message = `This session ended at ${formatTime(endsAt)}.`;
      else if (opensAt && new Date(opensAt).getTime() > now) message = `Check-in opens at ${formatDateTime(opensAt)}.`;
    }
    if (error.code === "too_far_in_advance" && typeof error.details.max_advance_days === "number") {
      message = `Bookings open ${error.details.max_advance_days} days ahead.`;
    }
    return { title: copy?.title ?? "Something went wrong", message, retryAfter, code: error.code };
  }
  return { title: "Something went wrong", message: "Please try again.", code: "unknown" };
}

export function errorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}
