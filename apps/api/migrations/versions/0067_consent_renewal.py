"""Candidate consent renewal and screening run consent expiry dates."""

from pathlib import Path

from alembic import op

revision = "0067_consent_renewal"
down_revision = "0066_company_delete"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0067_consent_renewal_down.sql").read_text("utf-8"))
