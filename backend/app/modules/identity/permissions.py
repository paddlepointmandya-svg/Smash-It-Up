"""Permission registry and system role matrix (source of truth; synced to the DB by ``courtos sync-rbac``)."""

from __future__ import annotations

PERMISSIONS: dict[str, str] = {
    "bookings.view": "View bookings, schedule and live court status",
    "bookings.create": "Create walk-in and phone bookings",
    "bookings.update": "Reschedule bookings",
    "bookings.cancel": "Cancel bookings",
    "bookings.checkin": "Check in, check out and mark no-shows",
    "bookings.override": "Override prices, policy windows and unpaid check-in",
    "customers.view": "View customer profiles",
    "customers.manage": "Create and edit customers",
    "payments.collect": "Record counter payments (cash, UPI, card)",
    "payments.refund": "Issue refunds",
    "courts.manage": "Manage courts, operating hours and maintenance blocks",
    "pricing.manage": "Manage pricing rules",
    "settings.manage": "Manage business settings and booking policy",
    "qr.manage": "View and print the venue's QR codes",
    "staff.manage": "Manage staff accounts and roles",
    "audit.view": "View the audit log",
    "reports.view": "View financial and operational reports",
    "expenses.manage": "Record and cancel business expenses",
    "cash.close": "Count the cash drawer and close the day",
    "pos.sell": "Sell products at the counter (Phase 4)",
    "inventory.view": "View stock (Phase 5)",
    "inventory.manage": "Manage products, purchases and stock (Phase 5)",
    "rentals.manage": "Check out and return rental equipment (Phase 5)",
    "memberships.manage": "Manage membership plans and credits (Phase 6)",
}

_ALL = frozenset(PERMISSIONS)

ROLE_DEFINITIONS: dict[str, tuple[str, str, frozenset[str]]] = {
    "owner": ("Owner", "Full business access (KVS Ventures).", _ALL),
    "manager": (
        "Manager",
        "Operations, reports and staff management.",
        _ALL - {"settings.manage"},
    ),
    "reception": (
        "Reception",
        "Bookings, check-ins, counter payments, POS and rentals.",
        frozenset(
            {
                "bookings.view",
                "bookings.create",
                "bookings.update",
                "bookings.cancel",
                "bookings.checkin",
                "customers.view",
                "customers.manage",
                "payments.collect",
                "pos.sell",
                "rentals.manage",
                "inventory.view",
                "cash.close",
            }
        ),
    ),
    "inventory_manager": (
        "Inventory Manager",
        "Stock, purchases and rental equipment.",
        frozenset({"bookings.view", "inventory.view", "inventory.manage", "rentals.manage"}),
    ),
}

# Only an owner may grant (or edit users holding) these roles.
PRIVILEGED_ROLES = frozenset({"owner", "manager"})
