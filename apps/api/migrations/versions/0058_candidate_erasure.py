"""Admin erasure: the candidates due for erasure, erasing a candidate, and erasure status."""

from pathlib import Path

from alembic import op

revision = "0058_candidate_erasure"
down_revision = "0057_fairness_check"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0058_candidate_erasure_down.sql").read_text("utf-8"))
