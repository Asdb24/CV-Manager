"""Add guarded storage for staff documents and scoped offline copies."""

from pathlib import Path

from alembic import op

revision = "0043_document_storage"
down_revision = "0042_guard_legacy_intake"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0043_document_storage_down.sql").read_text("utf-8"))
