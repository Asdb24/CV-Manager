"""Permanent deletion of a company that has never had any position."""

from pathlib import Path

from alembic import op

revision = "0066_company_delete"
down_revision = "0065_audit_repairs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0066_company_delete_down.sql").read_text("utf-8"))
