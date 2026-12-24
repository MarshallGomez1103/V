"""Migration 0015 adds plan_version=1 backfill to transcription_checkpoints."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from alembic import command
from alembic.config import Config

from voz.application.ports.transcription import TranscriptionSegment
from voz.application.ports.transcription_checkpoint import TranscriptionCheckpoint
from voz.domain.entities.transcription_job import (
    TranscriptionJob,
    TranscriptionJobState,
)
from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.migrate import (
    current_revision,
    head_revision,
    migrations_directory,
    upgrade_to_head,
)
from voz.infrastructure.persistence.transcription_checkpoints import (
    SqliteTranscriptionCheckpointStore,
)


def _config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    return config


def test_upgrade_backfills_plan_version_and_downgrade_drops_it(
    tmp_path: Path,
) -> None:
    job_id = UUID("11111111-1111-1111-1111-111111111111")
    project_id = UUID("22222222-2222-2222-2222-222222222222")
    media_id = UUID("33333333-3333-3333-3333-333333333333")
    now = datetime(2026, 12, 23, 12, 0, tzinfo=UTC)

    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    with engine.begin() as connection:
        config = _config()
        config.attributes["connection"] = connection
        command.upgrade(config, "0014_recording_trash")
        connection.exec_driver_sql(
            "INSERT INTO projects VALUES (?, 'P', ?)",
            (str(project_id), now.isoformat()),
        )
        connection.exec_driver_sql(
            "INSERT INTO media_assets "
            "(id,project_id,content_sha256,display_name,size_bytes,created_at) "
            "VALUES (?, ?, 'h', 'a.wav', 1, ?)",
            (str(media_id), str(project_id), now.isoformat()),
        )
        connection.exec_driver_sql(
            "INSERT INTO transcription_jobs "
            "(id,project_id,media_asset_id,state,progress,created_at,updated_at) "
            "VALUES (?, ?, ?, 'transcribing', 0.5, ?, ?)",
            (
                str(job_id),
                str(project_id),
                str(media_id),
                now.isoformat(),
                now.isoformat(),
            ),
        )
        connection.exec_driver_sql(
            "INSERT INTO transcription_checkpoints "
            "(id,job_id,chunk_index,process_start_ms,process_end_ms,"
            "owned_start_ms,owned_end_ms,provider_id,model_id,model_source,"
            "model_revision,requested_language,segments_json,language,progress,"
            "job_progress,completed_at) "
            "VALUES ('cp0', ?, 0, 0, 1000, 0, 1000, 'fake', 'tiny', NULL, NULL, "
            "NULL, '[]', 'es', 0.5, 0.5, ?)",
            (str(job_id), now.isoformat()),
        )

    upgrade_to_head(engine, tmp_path / "backups")
    assert current_revision(engine) == head_revision()

    store = SqliteTranscriptionCheckpointStore(engine)
    existing = store.list_for_job(job_id)
    assert len(existing) == 1
    assert existing[0].plan_version == 1

    # Persisting a v2 checkpoint preserves plan_version = 2.
    job = TranscriptionJob(
        id=job_id,
        project_id=project_id,
        media_asset_id=media_id,
        state=TranscriptionJobState.TRANSCRIBING,
        progress=1.0,
        created_at=now,
        updated_at=now,
    )
    store.commit(
        TranscriptionCheckpoint(
            job_id=job_id,
            chunk_index=1,
            process_start_ms=1000,
            process_end_ms=2000,
            owned_start_ms=1000,
            owned_end_ms=2000,
            provider_id="fake",
            model_id="tiny",
            model_source=None,
            model_revision=None,
            requested_language=None,
            segments=(TranscriptionSegment(1000, 2000, "hola"),),
            language="es",
            progress=1.0,
            job_progress=1.0,
            completed_at=now,
            plan_version=2,
        ),
        job,
    )
    rows = store.list_for_job(job_id)
    assert [row.plan_version for row in rows] == [1, 2]

    with engine.begin() as connection:
        config = _config()
        config.attributes["connection"] = connection
        command.downgrade(config, "0014_recording_trash")
        columns = {
            row[1]
            for row in connection.exec_driver_sql(
                "PRAGMA table_info('transcription_checkpoints')"
            )
        }
    assert "plan_version" not in columns
