"""CV integrity signals: read functions for the board's cache keys and one CV's extraction."""

from pathlib import Path

from alembic import op

revision = "0055_integrity_signals"
down_revision = "0054_screening_run"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0055_integrity_signals_down.sql").read_text("utf-8"))
