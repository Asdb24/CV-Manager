"""Keep typed rubric/source text readable under the existing Unicode contract."""

from pathlib import Path

from alembic import op

revision = "0032_rubric_text_readability"
down_revision = "0031_rubric_json_structure"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0032_rubric_text_readability_down.sql").read_text("utf-8"))
