"""Staff review of extracted CV facts, append-only, with page citations."""

from pathlib import Path

from alembic import op

revision = "0050_fact_review"
down_revision = "0049_session_replace"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0050_fact_review_down.sql").read_text("utf-8"))
