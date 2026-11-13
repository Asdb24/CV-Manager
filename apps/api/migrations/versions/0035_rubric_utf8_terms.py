"""Restore the exact approved Vietnamese terms in the normalized SQL guard."""

from pathlib import Path

from alembic import op

revision = "0035_rubric_utf8_terms"
down_revision = "0034_rubric_text_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0035_rubric_utf8_terms_down.sql").read_text("utf-8"))
