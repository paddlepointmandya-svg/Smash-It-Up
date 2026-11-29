"""Import every model module so ``Base.metadata`` is complete (Alembic autogenerate, tests)."""

from app.models.base import Base
from app.modules.audit import models as audit_models  # noqa: F401
from app.modules.customers import models as customer_models  # noqa: F401
from app.modules.facilities import models as facility_models  # noqa: F401
from app.modules.identity import models as identity_models  # noqa: F401

__all__ = ["Base"]
