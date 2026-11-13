"""Strict rubric JSON admission and immutable-data preflight."""

from pathlib import Path

from alembic import op

revision = "0031_rubric_json_structure"
down_revision = "0030_rubric_feature_guard"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0031_rubric_json_structure_down.sql").read_text("utf-8"))
