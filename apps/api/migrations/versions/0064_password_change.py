"""Mandatory password change after admin reset and self-service password change."""

from pathlib import Path

from alembic import op

revision = "0064_password_change"
down_revision = "0063_rubric_health"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0064_password_change_down.sql").read_text("utf-8"))
