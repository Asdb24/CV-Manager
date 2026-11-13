"""Admit bounded exact decimal representations without changing stored definitions."""

from pathlib import Path

from alembic import op

revision = "0029_rubric_exact_representation"
down_revision = "0028_rubric_reference_binding"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(
        Path(__file__).with_name("0029_rubric_exact_representation_down.sql").read_text("utf-8")
    )
