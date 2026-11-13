"""Separate immutable 1-5 authoring from frozen legacy scoring definitions."""

from pathlib import Path

from alembic import op

revision = "0026_rubric_authoring"
down_revision = "0025_position_jd"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0026_rubric_authoring_down.sql").read_text("utf-8"))
