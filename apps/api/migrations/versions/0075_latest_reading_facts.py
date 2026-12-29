"""Retire confirmed facts from superseded CV readings via a shared latest-reading helper."""

from pathlib import Path

from alembic import op

revision = "0075_latest_reading_facts"
down_revision = "0074_settled_work"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0075_latest_reading_facts_down.sql").read_text("utf-8"))
