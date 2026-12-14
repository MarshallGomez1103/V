"""Let library folders contain subfolders.

Revision ID: 0013_library_subfolders
Revises: 0012_library_folders
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013_library_subfolders"
down_revision: str | Sequence[str] | None = "0012_library_folders"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Existing folders keep a null parent: they stay at the top level and their
    # name keys are already the top-level keys. No row is rewritten.
    op.add_column(
        "library_folders", sa.Column("parent_id", sa.String(36), nullable=True)
    )


def downgrade() -> None:
    # Development and tests only. Subfolders become top-level folders; their
    # keys still carry the old parent, so no unique name can collide.
    op.execute("ALTER TABLE library_folders DROP COLUMN parent_id")
