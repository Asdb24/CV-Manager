"""Lock AI job dependencies, track purged company candidates, and report lost sessions as 401."""

from pathlib import Path

from alembic import op

revision = "0073_final_checks"
down_revision = "0072_contact_match"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0073_final_checks_down.sql").read_text("utf-8"))
