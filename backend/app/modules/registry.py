"""Routers added from Phase 2 onwards (imported by app.main)."""

from fastapi import APIRouter

from app.core.config import get_settings


def extra_routers() -> list[APIRouter]:
    from app.modules.booking_requests.router import public_router as request_public
    from app.modules.booking_requests.router import router as admin_requests
    from app.modules.bookings.router_admin import router as admin_bookings
    from app.modules.bookings.router_public import me_router, public_router
    from app.modules.commerce.router import admin_router as admin_refunds
    from app.modules.commerce.router import dev_router
    from app.modules.commerce.router import router as payments
    from app.modules.customers.router import router as admin_customers
    from app.modules.facilities.router import router as admin_venue
    from app.modules.finance.router import router as admin_finance
    from app.modules.inventory.router import router as admin_inventory
    from app.modules.qr.router import router as admin_qr

    routers = [
        public_router,
        me_router,
        admin_bookings,
        admin_refunds,
        admin_venue,
        admin_customers,
        admin_qr,
        admin_inventory,
        request_public,
        admin_requests,
        admin_finance,
        payments,
    ]
    if get_settings().dev_routes_enabled:
        routers.append(dev_router)
    return routers
