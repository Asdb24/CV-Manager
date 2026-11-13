"""Scoped company metadata, comparison indexes and guarded commands."""

from pathlib import Path

from alembic import op

revision = "0022_company_api"
down_revision = "0021_auth_hash_admission"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0022_company_api_down.sql").read_text("utf-8"))
