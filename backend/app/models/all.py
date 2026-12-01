"""Load every model module so ``Base.metadata`` is complete (Alembic autogenerate, FK resolution)."""

from app.models.base import Base
from app.modules.audit import models as audit_models  # noqa: F401
from app.modules.booking_requests import models as booking_request_models  # noqa: F401
from app.modules.bookings import models as booking_models  # noqa: F401
from app.modules.commerce import models as commerce_models  # noqa: F401
from app.modules.customers import models as customer_models  # noqa: F401
from app.modules.facilities import models as facility_models  # noqa: F401
from app.modules.finance import models as finance_models  # noqa: F401
from app.modules.identity import models as identity_models  # noqa: F401
from app.modules.inventory import models as inventory_models  # noqa: F401
from app.modules.qr import models as qr_models  # noqa: F401

__all__ = ["Base"]
