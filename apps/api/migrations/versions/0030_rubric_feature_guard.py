"""Forward approval guard for explicit protected-feature declarations."""

from pathlib import Path

from alembic import op

revision = "0030_rubric_feature_guard"
down_revision = "0029_rubric_exact_representation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0030_rubric_feature_guard_down.sql").read_text("utf-8"))
