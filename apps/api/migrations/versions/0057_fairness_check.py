"""Fairness check (fc-v1): what a check reads, and the recorded checks of an application."""

from pathlib import Path

from alembic import op

revision = "0057_fairness_check"
down_revision = "0056_screening_rescore"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0057_fairness_check_down.sql").read_text("utf-8"))
