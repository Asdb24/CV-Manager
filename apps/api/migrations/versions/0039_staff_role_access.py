"""Expose source-owned staff role permissions without purpose grants."""

from pathlib import Path

from alembic import op

revision = "0039_staff_role_access"
down_revision = "0038_candidate_search"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0039_staff_role_access_down.sql").read_text("utf-8"))
