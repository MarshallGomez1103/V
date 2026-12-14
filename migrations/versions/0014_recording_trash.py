"""Add the recording trash.

Revision ID: 0014_recording_trash
Revises: 0013_library_subfolders
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014_recording_trash"
down_revision: str | Sequence[str] | None = "0013_library_subfolders"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # A new table: no existing row changes, and every recording starts outside
    # the trash.
    op.create_table(
        "recording_trash",
        sa.Column(
            "media_asset_id",
            sa.String(36),
            sa.ForeignKey("media_assets.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("trashed_at", sa.String(40), nullable=False),
    )


def downgrade() -> None:
    # Development and tests only: every trashed recording is back in the library.
    op.drop_table("recording_trash")
