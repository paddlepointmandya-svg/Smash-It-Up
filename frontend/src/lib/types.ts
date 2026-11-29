// Types mirror the backend OpenAPI schema (/api/openapi.json). Money = integer paise; times = ISO with +05:30.

export type Audience = "staff" | "customer";

export interface Principal {
  type: "user" | "customer";
  id: string;
  name: string | null;
  email: string | null;
  phone_masked: string | null;
  roles: string[];
  permissions: string[];
}

export interface TokenOut {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  principal: Principal;
}

export interface OtpRequestOut {
  challenge_id: string;
  phone_masked: string;
  expires_in: number;
  resend_after: number;
  dev_code: string | null;
}

export interface CourtRef {
  id: string;
  code: string;
  slug: string;
  name: string;
  sport: string;
}

export interface PublicPolicy {
  allowed_durations: number[];
  slot_granularity_minutes: number;
  max_advance_days: number;
  hold_minutes: number;
  cancellation_cutoff_minutes: number;
  refund_percent_before_cutoff: number;
  /** Refund for cancellations after the cutoff (Smash It Up: 0). */
  refund_percent_after_cutoff: number;
  /** Whether players may still cancel online after the cutoff (until the start). */
  late_cancellation_allowed: boolean;
  customer_can_reschedule: boolean;
}

export interface FacilityPublic {
  slug: string;
  name: string;
  legal_name: string | null;
  timezone: string;
  currency: string;
  phone: string | null;
  email: string | null;
  address: string[];
  maps_url: string | null;
  courts: CourtRef[];
  policy: PublicPolicy;
  /** False until online payments are live: players see availability and book through reception. */
  online_booking_enabled: boolean;
}

export type PublicCourtState = "available" | "in_use" | "maintenance" | "closed";

export interface CourtStatus {
  court: CourtRef;
  state: PublicCourtState;
  until: string | null;
  next_free_at: string | null;
}

export type SlotReason = "booked" | "held" | "blocked" | "past" | "too_far" | "no_price" | "court_unavailable";

export interface Slot {
  start_at: string;
  end_at: string;
  available: boolean;
  reason: SlotReason | null;
  price_paise: number | null;
  labels: string[];
}

export interface Occupancy {
  start_at: string;
  end_at: string;
  kind: "booking" | "hold" | "block";
  booking_id: string | null;
  status: string | null;
}

export interface CourtAvailability {
  court: CourtRef;
  open_windows: { start_at: string; end_at: string }[];
  slots: Slot[];
  occupancy: Occupancy[];
}

export interface Availability {
  date: string;
  duration_minutes: number;
  granularity_minutes: number;
  timezone: string;
  generated_at: string;
  courts: CourtAvailability[];
}

export type BookingStatus = "held" | "confirmed" | "checked_in" | "completed" | "cancelled" | "expired" | "no_show";
export type PaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "partially_paid"
  | "refund_pending"
  | "refunded"
  | "partially_refunded"
  | "waived";

export interface Booking {
  id: string;
  reference: string;
  status: BookingStatus;
  payment_status: PaymentStatus;
  source: string;
  court: CourtRef;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  price_paise: number;
  discount_paise: number;
  total_paise: number;
  /** Money kept after pending refunds settle. */
  paid_paise: number;
  balance_paise: number;
  refund_due_paise: number;
  /** Counter refunds created but not yet handed back (they still count as paid until settled). */
  refund_pending_paise: number;
  hold_expires_at: string | null;
  customer_name: string | null;
  customer_phone_masked: string | null;
  can_cancel: boolean;
  can_reschedule: boolean;
  /** What cancelling right now would refund (server-computed from the policy and the clock). */
  refund_if_cancelled_percent: number;
  refund_if_cancelled_paise: number;
  change_deadline: string | null;
  view_url: string | null;
  created_at: string;
}

export interface StatusChange {
  from_status: string | null;
  to_status: string;
  changed_at: string;
  actor_type: string;
  reason: string | null;
}

export interface PaymentRow {
  id: string;
  provider: string;
  method: string;
  status: string;
  amount_paise: number;
  reference: string | null;
  captured_at: string | null;
  created_at: string;
}

export type RefundStatus = "pending" | "processed" | "failed";

export interface RefundRow {
  id: string;
  amount_paise: number;
  /** Counter (provider "manual": cash/UPI/card) refunds stay `pending` until staff hand the money back and settle them. */
  status: RefundStatus | (string & {});
  reason: string | null;
  created_at: string;
  processed_at?: string | null;
  provider?: string;
  method?: string | null;
  reference?: string | null;
  /** provider == "manual" && status == "pending" */
  can_settle?: boolean;
}

/** GET /admin/refunds item. */
export interface AdminRefund extends RefundRow {
  sale_id: string;
  sale_number: string;
  booking_id: string | null;
  booking_reference: string | null;
  customer_name: string | null;
}

export type SettleMethod = "cash" | "upi" | "card" | "bank_transfer" | "other";

export interface AdminBooking extends Booking {
  customer_id: string | null;
  customer_phone: string | null;
  guest_name: string | null;
  notes: string | null;
  customer_note: string | null;
  sale_id: string | null;
  sale_number: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  reschedule_count: number;
  history: StatusChange[];
  payments: PaymentRow[];
  refunds: RefundRow[];
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface Checkout {
  booking: Booking;
  payment: { id: string; provider: string; amount_paise: number; checkout: { type: string; order_id: string; url: string; amount_paise: number; currency: string } } | null;
}

export interface MockOrder {
  order_id: string;
  amount_paise: number;
  currency: string;
  merchant: string;
  status: string;
}

export interface QrResolve {
  kind: "facility" | "court";
  facility_slug: string;
  court_id: string | null;
  court_slug: string | null;
  court_name: string | null;
  code: string;
}

export type BoardState = "available" | "booked" | "in_play" | "held" | "maintenance" | "closed";

export interface BoardEntry {
  booking_id: string;
  reference: string;
  status: BookingStatus;
  payment_status: PaymentStatus;
  start_at: string;
  end_at: string;
  customer_name: string | null;
  total_paise: number;
}

export interface CourtBoard {
  court: CourtRef;
  state: BoardState;
  until: string | null;
  next_free_at: string | null;
  current: BoardEntry | null;
  upcoming: BoardEntry[];
  today: BoardEntry[];
}

export interface Live {
  now: string;
  timezone: string;
  courts: CourtBoard[];
}

export interface Customer {
  id: string;
  phone_e164: string;
  full_name: string | null;
  email: string | null;
  notes: string | null;
  is_blocked: boolean;
  marketing_opt_in: boolean;
  whatsapp_opt_in: boolean;
  source: string;
  created_at: string;
}

export interface QrCodeRow {
  id: string;
  kind: "facility" | "court";
  court_id: string | null;
  label: string;
  code: string;
  url: string;
  is_active: boolean;
  scan_count: number;
  last_scanned_at: string | null;
  created_at: string;
}

export interface CourtAdmin extends CourtRef {
  display_order: number;
  is_active: boolean;
  online_booking_enabled: boolean;
  description: string | null;
}

export interface HoursWindow {
  day_of_week: number;
  open_minute: number;
  close_minute: number;
}

export interface Block {
  id: string;
  court_id: string;
  start_at: string;
  end_at: string;
  reason: string;
  note: string | null;
  created_at: string;
}

export interface PricingRule {
  id: string;
  name: string;
  court_id: string | null;
  days_of_week: number[];
  start_minute: number;
  end_minute: number;
  rate_per_hour_paise: number;
  priority: number;
  valid_from: string | null;
  valid_to: string | null;
  is_active: boolean;
}

export interface BookingPolicy {
  slot_granularity_minutes: 15 | 30 | 60;
  allowed_durations: number[];
  hold_minutes: number;
  min_lead_minutes: number;
  max_advance_days: number;
  max_active_holds_per_customer: number;
  cancellation_cutoff_minutes: number;
  refund_percent_before_cutoff: number;
  refund_percent_after_cutoff: number;
  late_cancellation_allowed: boolean;
  customer_can_reschedule: boolean;
  checkin_opens_minutes_before: number;
  no_show_grace_minutes: number;
  assume_attended_if_not_checked_in: boolean;
  gst_rate_bps: number;
  prices_include_gst: true;
}
