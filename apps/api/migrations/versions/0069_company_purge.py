"""Permanent deletion of any company with its positions and applications, plus preview."""

from pathlib import Path

from alembic import op

revision = "0069_company_purge"
down_revision = "0068_screening_no_cap"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0069_company_purge_down.sql").read_text("utf-8"))
