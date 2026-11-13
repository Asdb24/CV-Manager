"""Forward repair of explicitly qualified source-reference columns."""
from pathlib import Path
from alembic import op
revision = "0028_rubric_reference_binding"
down_revision = "0027_rubric_authoring_validation"
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))

def downgrade() -> None:
    op.execute(Path(__file__).with_name("0028_rubric_reference_binding_down.sql").read_text("utf-8"))
