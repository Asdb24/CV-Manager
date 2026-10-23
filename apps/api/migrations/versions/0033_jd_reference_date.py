"""Forward validation repair; existing malformed history refuses transactionally."""

from pathlib import Path
from alembic import op

revision = "0033_jd_reference_date"
down_revision = "0032_rubric_text_readability"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0033_jd_reference_date_down.sql").read_text("utf-8"))
