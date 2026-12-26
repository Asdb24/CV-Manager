"""Work stops on what staff can no longer open; readers of one thing follow one rule."""

from pathlib import Path

from alembic import op

revision = "0071_visible_work"
down_revision = "0070_ai_pace"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0071_visible_work_down.sql").read_text("utf-8"))
