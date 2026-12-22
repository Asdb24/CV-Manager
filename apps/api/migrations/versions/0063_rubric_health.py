"""Read-only rubric health aggregate counts per criterion (Sub-Plan C)."""

from pathlib import Path

from alembic import op

revision = "0063_rubric_health"
down_revision = "0062_staff_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0063_rubric_health_down.sql").read_text("utf-8"))
