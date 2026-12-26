"""Remove the batch size cap from screening item addition and run rescore."""

from pathlib import Path

from alembic import op

revision = "0068_screening_no_cap"
down_revision = "0067_consent_renewal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0068_screening_no_cap_down.sql").read_text("utf-8"))
