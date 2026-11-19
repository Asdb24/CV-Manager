"""Login may close the account's oldest live session when the limit is reached."""

from pathlib import Path

from alembic import op

revision = "0049_session_replace"
down_revision = "0048_assessment"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0049_session_replace_down.sql").read_text("utf-8"))
