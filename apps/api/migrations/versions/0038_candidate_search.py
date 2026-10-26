"""Match phone searches to the existing scoped phone-key normalization."""

from pathlib import Path

from alembic import op

revision = "0038_candidate_search"
down_revision = "0037_candidate_limits"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0038_candidate_search_down.sql").read_text("utf-8"))
