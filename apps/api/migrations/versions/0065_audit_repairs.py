"""Repairs: evidence of removed CVs, clocks set back, reads racing an erasure, long cursors."""

from pathlib import Path

from alembic import op

revision = "0065_audit_repairs"
down_revision = "0064_password_change"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0065_audit_repairs_down.sql").read_text("utf-8"))
