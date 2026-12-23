"""Add plan_version to transcription_checkpoints.

Existing rows receive plan_version = 1 (the fixed-duration chunk plan), so
in-flight jobs resume seamlessly after upgrading to VAD-based chunk planning.

Revision ID: 0015_checkpoint_plan_version
Revises: 0014_recording_trash
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015_checkpoint_plan_version"
down_revision: str | Sequence[str] | None = "0014_recording_trash"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add plan_version defaulting existing rows to 1 with a positive check."""
    with op.batch_alter_table("transcription_checkpoints") as batch:
        batch.add_column(
            sa.Column(
                "plan_version",
                sa.Integer(),
                nullable=False,
                server_default="1",
            )
        )
        batch.create_check_constraint(
            "plan_version_positive",
            "plan_version >= 1",
        )


def downgrade() -> None:
    """Drop plan_version (development and tests only)."""
    with op.batch_alter_table("transcription_checkpoints") as batch:
        batch.drop_constraint("plan_version_positive", type_="check")
        batch.drop_column("plan_version")
