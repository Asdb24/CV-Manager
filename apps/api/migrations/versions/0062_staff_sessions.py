"""Administrator password reset, staff sessions with an end reason, staff display names."""

from pathlib import Path

from alembic import op

revision = "0062_staff_sessions"
down_revision = "0061_staff_chat"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0062_staff_sessions_down.sql").read_text("utf-8"))
