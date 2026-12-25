"""The board's remaining-time estimate counts the AI's real pace, not one job's run time."""

from pathlib import Path

from alembic import op

revision = "0070_ai_pace"
down_revision = "0069_company_purge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0070_ai_pace_down.sql").read_text("utf-8"))
