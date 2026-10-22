"""Bounded own-purpose discovery and purpose-guarded staff owner labels."""

from pathlib import Path

from alembic import op

revision = "0024_company_ui_context"
down_revision = "0023_company_parent_guard"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0024_company_ui_context_down.sql").read_text("utf-8"))
