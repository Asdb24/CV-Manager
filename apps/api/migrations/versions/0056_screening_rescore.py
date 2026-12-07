"""Rescoring a screening run under the position's newer approved rubric."""

from pathlib import Path

from alembic import op

revision = "0056_screening_rescore"
down_revision = "0055_integrity_signals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0056_screening_rescore_down.sql").read_text("utf-8"))
