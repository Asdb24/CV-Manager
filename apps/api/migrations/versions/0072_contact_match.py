"""Normalize phone keys uniformly and re-check policy and consent per candidate page row."""

from pathlib import Path

from alembic import op

revision = "0072_contact_match"
down_revision = "0071_visible_work"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0072_contact_match_down.sql").read_text("utf-8"))
