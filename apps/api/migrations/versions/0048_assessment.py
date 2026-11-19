"""Staff assessments on the pinned 1-5/Unknown rubric, append-only."""

from pathlib import Path

from alembic import op

revision = "0048_assessment"
down_revision = "0047_shared_session_lock"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0048_assessment_down.sql").read_text("utf-8"))
