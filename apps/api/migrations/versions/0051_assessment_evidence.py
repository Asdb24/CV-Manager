"""Ratings cite reviewed CV facts; the fact-less fallback stays a staff attestation."""

from pathlib import Path

from alembic import op

revision = "0051_assessment_evidence"
down_revision = "0050_fact_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0051_assessment_evidence_down.sql").read_text("utf-8"))
