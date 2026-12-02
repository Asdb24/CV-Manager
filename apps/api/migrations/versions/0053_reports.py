"""Read-only staff reports: counts and confirmed-score rows under current authority."""

from pathlib import Path

from alembic import op

revision = "0053_reports"
down_revision = "0052_ai_proposal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0053_reports_down.sql").read_text("utf-8"))
