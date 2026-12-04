"""Batch screening runs: a run per dropped batch, its items and the read-only board."""

from pathlib import Path

from alembic import op

revision = "0054_screening_run"
down_revision = "0053_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0054_screening_run_down.sql").read_text("utf-8"))
