"""Keep the established composite-FK failure while retaining active-parent locks."""

from pathlib import Path

from alembic import op

revision = "0023_company_parent_guard"
down_revision = "0022_company_api"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(
        Path(__file__).with_name("0023_company_parent_guard_down.sql").read_text("utf-8")
    )
