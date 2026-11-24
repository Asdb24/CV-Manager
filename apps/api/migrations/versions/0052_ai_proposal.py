"""Local AI jobs and append-only proposals; ratings derive their source from the proposal."""

from pathlib import Path

from alembic import op

revision = "0052_ai_proposal"
down_revision = "0051_assessment_evidence"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0052_ai_proposal_down.sql").read_text("utf-8"))
