"""Persist versioned staff PDF admissions beside their guarded file intents."""

from pathlib import Path

from alembic import op

revision = "0044_staff_pdf_upload"
down_revision = "0043_document_storage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0044_staff_pdf_upload_down.sql").read_text("utf-8"))
