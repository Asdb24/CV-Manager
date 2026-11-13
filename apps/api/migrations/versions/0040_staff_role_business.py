"""Replace selected-purpose authority through an attributed forward-only upgrade."""

from pathlib import Path

from alembic import op

revision = "0040_staff_role_business"
down_revision = "0039_staff_role_access"
branch_labels = None
depends_on = None

# Protected operator inventory: execute with the migration role before applying
# this revision, with explicit page arguments. Only identifiers/counts are read.
# It remains available as source if the transactional migration refuses.
LEGACY_INVENTORY_SQL = """
SELECT tenant_id,candidate_id,count(*) AS context_count
FROM cv.candidate_context
WHERE (%(after_tenant)s::uuid IS NULL OR
 (tenant_id,candidate_id)>(%(after_tenant)s::uuid,%(after_candidate)s::uuid))
GROUP BY tenant_id,candidate_id HAVING count(*)>1
ORDER BY tenant_id,candidate_id LIMIT %(limit)s
"""


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text("utf-8"))


def downgrade() -> None:
    op.execute(Path(__file__).with_name("0040_staff_role_business_down.sql").read_text("utf-8"))
