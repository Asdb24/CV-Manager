"""Guarded positions, immutable attributed JD revisions and explicit readiness."""

from pathlib import Path

from alembic import op

revision = "0025_position_jd"
down_revision = "0024_company_ui_context"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0025_position_jd_down.sql").read_text("utf-8"))
