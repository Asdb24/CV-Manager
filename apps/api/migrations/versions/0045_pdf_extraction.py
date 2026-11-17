"""Protect staff PDF extraction results and restartable run history."""

from pathlib import Path

from alembic import op

revision = "0045_pdf_extraction"
down_revision = "0044_staff_pdf_upload"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0045_pdf_extraction_down.sql").read_text("utf-8"))
