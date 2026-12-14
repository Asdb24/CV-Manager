"""The screening board read as one set-based query, and one row of it for the intake."""

from pathlib import Path

from alembic import op

revision = "0060_screening_board_v3"
down_revision = "0059_privacy_fence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0060_screening_board_v3_down.sql").read_text("utf-8"))
