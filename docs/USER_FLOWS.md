# User Flows & Booking Lifecycle

## 1. Booking lifecycle (state machine)

```mermaid
stateDiagram-v2
  [*] --> held: customer creates (online / QR / agent)
  [*] --> confirmed: staff creates (walk-in / phone)
  held --> confirmed: payment captured (verified event) / staff confirms
  held --> expired: hold timeout (lazy + sweeper)
  held --> cancelled: customer or staff cancels
  expired --> confirmed: late payment captured AND slot still honourable
  confirmed --> checked_in: staff check-in (window opens 30 min before start)
  confirmed --> cancelled: customer until start (refund 60% if ≥ 24 h ahead, else 0) / staff any time
  confirmed --> no_show: staff, after start + grace
  confirmed --> completed: sweeper after end (policy: assume attended)
  checked_in --> completed: staff check-out (only from checked_in) / sweeper at end
  completed --> [*]
  cancelled --> [*]
  no_show --> [*]
```

**Blocking statuses** (occupy the court): `held`, `confirmed`, `checked_in`. Everything else frees the slot. When a customer leaves early (`completed`) or is marked `no_show`, the remaining time becomes bookable for walk-ins.

| Transition | Who | Guards |
|---|---|---|
| → held | customer | OTP-verified; court active and online-enabled; aligned to grid; allowed duration; inside operating hours; no block; not in the past; within advance window; customer has fewer than `max_active_holds` holds; customer not blocked |
| → confirmed (direct) | staff `bookings.create` | Same as above, except staff may book the **current** slot; price override needs `bookings.override` |
| held → confirmed | system (payment) / staff | Sale fully paid, or staff accepts pay-later. If the hold already lapsed, the slot is re-validated first (court active, start in the future, no block, other dead holds cleared); otherwise the payment is refunded (online) or refused with `hold_expired` (counter — nothing recorded) |
| held → expired | system | `now ≥ hold_expires_at` |
| expired → confirmed | system | Captured payment arrives late and the same checks pass, then the exclusion constraint; otherwise auto-refund |
| confirmed → checked_in | staff `bookings.checkin` | `start − 30 min ≤ now < end`; balance due must be 0 (any payment label, incl. `refund_pending`), else only with `bookings.override` |
| checked_in → completed | staff `bookings.checkin` / sweeper | check-out only from `checked_in`; a confirmed booking is completed by the sweeper after its end, never by a manual check-out |
| confirmed → cancelled | customer | `now < start`: ≥ 24 h before start → 60% refund, later → none (`late_cancellation_allowed`); after the start `change_window_closed` |
| confirmed → cancelled | staff `bookings.cancel` | Refund requires `payments.refund` |
| confirmed → no_show | staff `bookings.checkin` | `now ≥ start + grace` |
| reschedule (held/confirmed) | customer (same price, before cutoff) / staff `bookings.update` | Court lock + exclusion constraint; price delta recorded as `booking_adjustment` |

Every transition writes `booking_status_history` and `audit_logs` in the same transaction.

## 2. Payment status (mirrors the sale)

`unpaid` → `pending` (online order created) → `paid` | back to `unpaid` on failure.
Refunds move `paid` → `refund_pending` (counter refunds until the desk hands the money back; gateway refunds until the provider confirms) → `refunded` / `partially_refunded`. Partial counter payments give `partially_paid`. `waived` = staff-approved complimentary. Cancelled, expired and no-show bookings show `balance_paise = 0`.

## 3. Flows

### F1 — QR walk-up booking (primary)
1. Player scans the **Court 1** sticker → `/q/court-1` (permanent, ADR-030); the SPA resolves the code, records the scan, and opens `/book/court-1?qr=court-1` straight away. The entrance sticker (`/q/smash-it-up`) opens `/book` with both courts.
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
`My Bookings` → **Cancel** (visible until the session starts) → the dialog shows the exact refund the API computed for *now* (`refund_if_cancelled_paise`): 60% when the start is 24 h or more away, otherwise a "No refund — cancelling frees the court" warning → confirm → status `cancelled`. Online payments are refunded through the provider (mock: instant; Razorpay: `refund.processed` webhook); cash/UPI paid at the desk becomes a pending refund collected at reception.

### F6 — Staff cancellation / refund
Booking drawer → **Cancel** → reason → refund mode: *None / Full / Policy / Custom amount*. Refunds need `payments.refund` (manager/owner). Gateway payments are refunded through the provider. Counter payments create a **pending** refund: the booking shows *Refund pending*, and it is listed under **Bookings → Pending refunds**.

### F6a — Handing back a counter refund
Reception (`payments.collect`) → **Pending refunds** (or the booking drawer) → **Mark refunded** → method (cash / UPI / card / bank transfer / other) + optional reference → the refund becomes `processed`, the booking `refunded`, audited as `refund.settled`. A customer who cancels a cash-paid booking online sees "collect your refund at the front desk".

### F7 — Reschedule
Staff: drag-free form — new court/time/duration → the engine validates → the agreed discount is kept (a new agreed price needs `bookings.override`) → the sale gets a ±adjustment line → payment status recalculated (balance due or refund due). Expired holds cannot be moved (`hold_expired`).
Customer: allowed before cutoff to a slot with the **same price**; otherwise they are directed to reception.

### F8 — Maintenance block
Manager → **Courts** → **Block time** (court, start, end, reason). If confirmed bookings overlap, the API returns them (`409 block_conflicts_with_bookings`); the manager reschedules or cancels them first. Blocks appear on the availability grid as *Unavailable*.

### F9 — Late payment edge case
The hold expired at 18:10 and the payment was captured at 18:11:
- slot still free (other people's dead holds don't count) → booking re-confirmed;
- slot taken, court blocked for maintenance, court deactivated, or the start time already passed → booking stays/becomes `expired`, a full refund is created automatically, and an audit entry is recorded;
- money arriving for a booking that was meanwhile **cancelled** refunds only that payment — an earlier "no refund" decision stands;
- a duplicate capture (abandoned first checkout) is refunded; the booking stays `paid` and can be checked in.

### F14 — Desk sends a WhatsApp message (free, one tap)
Admin → Bookings → open a booking → **Send confirmation** / **Send reminder** (or **Send cancellation** on a cancelled booking). WhatsApp opens with the message written — court, day, time, reference and what is left to pay — and the staff member presses send, so it comes from the venue's own number. The walk-in success screen has the same button, and the Requests inbox already had one. A booking with no phone says so instead. Automatic sending needs the Cloud API (ADR-029).

### F13 — Player checks their own slots (no code)
`/my-bookings` while online booking is off: type the number you booked with → upcoming bookings and open requests, each with day, time, court, duration, status ("Booked" / "We'll call you") and what is left to pay at the desk. No one-time code, no name shown, no past bookings. Changes and cancellations go through Call / WhatsApp. Too many checks from one number or network → "Too many checks. Try again later, or call us." When online payment goes live the signed-in page (pay, cancel) returns automatically.

### F12 — Money (owner) and the nightly cash count (reception)
Admin → **Money** [`reports.view`]: pick Today / Last 7 days / This month → money in, money out (expenses + refunds), what's left over; how they paid, what was sold, what it went on; rental deposits and pending refunds flagged as "money that isn't ours"; **Expenses** (add, or cancel with a reason — entries are never deleted, and a cash expense can be marked as paid from the owner's pocket rather than the drawer); **Still to collect** lists pay-later bookings and unpaid sales. **Download for the accountant** gives one CSV of every rupee in and out.
Admin → **Close the day** [`cash.close`, reception included]: the page shows what the drawer should hold (float + cash taken − cash refunded − cash paid from the drawer), the desk counts and types the total, and any difference needs a one-line note. Once closed, a drawer-cash expense on that date is refused; the owner can **Correct** a saved count, and the old figures stay in the audit log.

### F11 — Player asks for a slot (online payment off)
`/book` shows: Call and WhatsApp buttons (venue phone, else 8904534545), the day strip, **How long** and **Time** dropdowns (only free times, with the price), name, mobile, optional note → **Send request**. The player sees "Request sent" with the reference and Call / WhatsApp buttons; the slot is confirmed only after the desk calls. A taken time is refused with "no longer free". Desk: Admin → **Requests** (badge = new): Call / WhatsApp, **Book it** (creates the booking; pick Pay later, or Paid · Cash / UPI / Card to record the money taken at the desk in the same step) or Decline; a red "Time taken" tag shows if someone else booked it meanwhile. Orders that arrive by phone or in person are booked through Walk-in.

### F10 — Staff login & roles
Email + password → access token (15 min) + refresh cookie (12 h staff). Five failed attempts lock the account for 15 minutes; while locked, sign-in answers exactly like a wrong password. A password change signs the person out everywhere. The menu shows only modules the role can use; the backend enforces the same permissions.

Admin → Staff (owner/`staff.manage`): add a person (name, email login, temporary password, one role in plain words: Reception / Manager / Inventory / Owner), change their role, reset their password (signs them out), or switch their login off (history kept). You cannot edit your own account there.
