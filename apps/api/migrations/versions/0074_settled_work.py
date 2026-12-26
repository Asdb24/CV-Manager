"""Close failed PDF parses at once, skip withdrawn rescores, and report purged applications."""

from pathlib import Path

from alembic import op

revision = "0074_settled_work"
down_revision = "0073_final_checks"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0074_settled_work_down.sql").read_text("utf-8"))
