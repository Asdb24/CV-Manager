"""The privacy fence: erasures, withdrawals and policy revocations a restored copy must keep."""

from pathlib import Path

from alembic import op

revision = "0059_privacy_fence"
down_revision = "0058_candidate_erasure"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0059_privacy_fence_down.sql").read_text("utf-8"))
