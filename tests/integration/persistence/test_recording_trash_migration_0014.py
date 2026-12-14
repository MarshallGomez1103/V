"""Migration 0014 adds an empty trash and keeps every recording in the library."""

from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config

from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.migrate import (
    current_revision,
    head_revision,
    migrations_directory,
    upgrade_to_head,
)


def _config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    return config


def test_upgrade_starts_with_an_empty_trash_and_downgrade_drops_it(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    with engine.begin() as connection:
        config = _config()
        config.attributes["connection"] = connection
        command.upgrade(config, "0013_library_subfolders")
        connection.exec_driver_sql("INSERT INTO projects VALUES ('p', 'P', 'now')")
        connection.exec_driver_sql(
            "INSERT INTO media_assets "
            "(id,project_id,content_sha256,display_name,size_bytes,created_at) "
            "VALUES ('m','p','h','a.wav',1,'now')"
        )
    upgrade_to_head(engine, tmp_path / "backups")
    assert current_revision(engine) == head_revision()
    with engine.begin() as connection:
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM recording_trash").scalar()
            == 0
        )
        connection.exec_driver_sql(
            "INSERT INTO recording_trash VALUES ('m', '2026-12-14T00:00:00+00:00')"
        )
        connection.exec_driver_sql("DELETE FROM media_assets WHERE id = 'm'")
        # Erasing a recording takes its trash row with it.
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM recording_trash").scalar()
            == 0
        )
    with engine.begin() as connection:
        config = _config()
        config.attributes["connection"] = connection
        command.downgrade(config, "0013_library_subfolders")
        tables = {
            row[0]
            for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
    assert "recording_trash" not in tables
