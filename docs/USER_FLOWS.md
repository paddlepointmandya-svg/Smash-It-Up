# User Flows & Booking Lifecycle

## 1. Booking lifecycle (state machine)

```mermaid
stateDiagram-v2
  [*] --> held: customer creates (online / QR / agent)
  [*] --> confirmed: staff creates (walk-in / phone)
  held --> confirmed: payment captured (verified event) / staff confirms
  held --> expired: hold timeout (lazy + sweeper)
  held --> cancelled: customer or staff cancels
  expired --> confirmed: late payment captured AND slot still free
  confirmed --> checked_in: staff check-in (window opens 30 min before start)
  confirmed --> cancelled: customer before cutoff / staff any time
  confirmed --> no_show: staff, after start + grace
  confirmed --> completed: sweeper after end (policy: assume attended)
  checked_in --> completed: staff check-out / sweeper at end
  completed --> [*]
  cancelled --> [*]
  no_show --> [*]
```

**Blocking statuses** (occupy the court): `held`, `confirmed`, `checked_in`. Everything else frees the slot. When a customer leaves early (`completed`) or is marked `no_show`, the remaining time becomes bookable for walk-ins.

| Transition | Who | Guards |
|---|---|---|
| → held | customer | OTP-verified; court active and online-enabled; aligned to grid; allowed duration; inside operating hours; no block; not in the past; within advance window; customer has fewer than `max_active_holds` holds; customer not blocked |
| → confirmed (direct) | staff `bookings.create` | Same as above, except staff may book the **current** slot; price override needs `bookings.override` |
| held → confirmed | system (payment) / staff | Sale fully paid, or staff accepts pay-later |
| held → expired | system | `now ≥ hold_expires_at` |
| expired → confirmed | system | Captured payment arrives late; re-insert passes the exclusion constraint; otherwise auto-refund |
| confirmed → checked_in | staff `bookings.checkin` | `start − 30 min ≤ now < end`; unpaid allowed only with `bookings.override` |
| confirmed → cancelled | customer | `now ≤ start − cutoff` (else `change_window_closed`); refund per policy |
| confirmed → cancelled | staff `bookings.cancel` | Refund requires `payments.refund` |
| confirmed → no_show | staff `bookings.checkin` | `now ≥ start + grace` |
| reschedule (held/confirmed) | customer (same price, before cutoff) / staff `bookings.update` | Court lock + exclusion constraint; price delta recorded as `booking_adjustment` |

Every transition writes `booking_status_history` and `audit_logs` in the same transaction.

## 2. Payment status (mirrors the sale)

`unpaid` → `pending` (online order created) → `paid` | back to `unpaid` on failure.
Refunds move `paid` → `partially_refunded` → `refunded`. Partial counter payments give `partially_paid`. `waived` = staff-approved complimentary.

## 3. Flows

### F1 — QR walk-up booking (primary)
1. Player scans the **Court 1** sticker → `/q/{code}`; the SPA resolves the code, records the scan, and opens `/book/court-1?src=qr`.
2. Today is preselected, along with a 60-minute duration and the next free slots. Each slot shows its price and peak/off-peak label.
3. Player taps **18:00–19:00 · ₹600** → **Continue**.
4. Phone number → OTP (dev: code echoed; prod: WhatsApp/SMS) → name, if new.
5. `POST /me/bookings` creates a **10-minute hold**, a sale, and an online payment; the SPA shows a countdown and opens checkout.
6. Payment succeeds → the provider calls the signed webhook → booking **confirmed**.
7. Confirmation page: reference `SIU-7K4Q9M`, court, time, amount, a **booking QR**, directions and a cancel link.
Errors: the slot was taken meanwhile → `409 slot_unavailable` → the UI refreshes slots and keeps the selection context. Hold expired → "Your hold expired" → one tap rebooks if the slot is still free.

### F2 — Online booking from home
Same as F1 starting at `/book` (court choice tabs: *Any court*, *Court 1*, *Court 2*). Date strip shows 14 days.

### F3 — Reception walk-in (≤ 4 steps)
1. **Live Courts** shows *Court 2 — Available now*. Tap **Book now** (court and current slot prefilled).
2. Duration chips (30/60/90/120).
3. Customer: type a phone number (autocomplete existing), or a name only for anonymous.
4. Payment: **Cash · UPI · Card · Pay later** → **Confirm**.
The booking is `confirmed` immediately; the payment is recorded as captured (manual provider) with the cashier's ID. A receipt is available.

### F4 — Check-in with booking QR
1. Customer shows the booking QR (or says the reference).
2. Reception opens **Check-in**, scans with the device camera (BarcodeDetector) or types `SIU-…`.
3. The system validates the window, status and payment → **Checked in**; the court shows *In play until 19:00*.
4. Unpaid → prompt to collect payment first (override requires permission).

### F5 — Customer cancellation
`My Bookings` → **Cancel** (visible until cutoff) → confirm → status `cancelled`. A refund is issued through the original provider per policy (mock: instant; Razorpay: `refund.processed` webhook). After the cutoff the button is replaced by "Contact reception".

### F6 — Staff cancellation / refund
Booking drawer → **Cancel** → reason → refund mode: *None / Full / Policy / Custom amount*. Refunds need `payments.refund` (manager/owner). Counter payments are refunded as cash or UPI (recorded by staff).

### F7 — Reschedule
Staff: drag-free form — new court/time/duration → the engine validates → the sale gets a ±adjustment line → payment status recalculated (balance due or refund due).
Customer: allowed before cutoff to a slot with the **same price**; otherwise they are directed to reception.

### F8 — Maintenance block
Manager → **Courts** → **Block time** (court, start, end, reason). If confirmed bookings overlap, the API returns them (`409 block_conflicts_with_bookings`); the manager reschedules or cancels them first. Blocks appear on the availability grid as *Unavailable*.

### F9 — Late payment edge case
The hold expired at 18:10 and the payment was captured at 18:11:
- slot still free → booking re-confirmed (`expired → confirmed`);
- slot taken by someone else → booking stays `expired`, a full refund is created automatically, and an audit entry and customer message are recorded.

### F10 — Staff login & roles
Email + password → access token (15 min) + refresh cookie (12 h staff). Five failed attempts lock the account for 15 minutes. The menu shows only modules the role can use; the backend enforces the same permissions.
