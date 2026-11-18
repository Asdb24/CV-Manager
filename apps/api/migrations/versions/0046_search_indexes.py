"""Trigram search indexes and an application stage index."""

from pathlib import Path

from alembic import op

revision = "0046_search_indexes"
down_revision = "0045_pdf_extraction"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0046_search_indexes_down.sql").read_text("utf-8"))
