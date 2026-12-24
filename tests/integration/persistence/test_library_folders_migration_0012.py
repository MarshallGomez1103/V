"""Upgrade and downgrade virtual folders on a populated database."""

import sqlite3
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect

from voz.infrastructure.persistence.database import create_sqlite_engine
from voz.infrastructure.persistence.migrate import (
    current_revision,
    head_revision,
    migrations_directory,
    upgrade_to_head,
)


def test_upgrade_backup_and_downgrade_preserve_existing_recordings(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0011_transcription_clip_and_queue")
        connection.exec_driver_sql(
            "INSERT INTO projects VALUES ('p', 'Project', 'now')"
        )
        connection.exec_driver_sql(
            "INSERT INTO media_assets "
            "(id,project_id,content_sha256,display_name,size_bytes,created_at) "
            "VALUES ('m','p','h','a.wav',1,'now')"
        )
    backup_dir = tmp_path / "backups"
    upgrade_to_head(engine, backup_dir)
    assert current_revision(engine) == head_revision()
    with sqlite3.connect(next(backup_dir.glob("voz-*.sqlite3"))) as backup:
        assert backup.execute("SELECT COUNT(*) FROM media_assets").fetchone()[0] == 1
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        connection.exec_driver_sql(
            "INSERT INTO library_folders (id, name, name_key, upload_project_id) "
            "VALUES ('f','Topic','topic','p')"
        )
        connection.exec_driver_sql(
            "INSERT INTO library_folder_assignments VALUES ('m','f')"
        )
        command.downgrade(config, "0011_transcription_clip_and_queue")
    assert "library_folders" not in inspect(engine).get_table_names()
    with engine.connect() as connection:
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM media_assets").scalar_one()
            == 1
        )
    engine.dispose()


def test_backup_predates_the_migration_and_round_trip_restores_empty_tables(
    tmp_path: Path,
) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0011_transcription_clip_and_queue")
    backup_dir = tmp_path / "backups"
    upgrade_to_head(engine, backup_dir)
    with sqlite3.connect(next(backup_dir.glob("voz-*.sqlite3"))) as backup:
        names = {row[0] for row in backup.execute("SELECT name FROM sqlite_master")}
    assert "projects" in names
    assert "library_folders" not in names
    assert "library_folder_assignments" not in names
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.downgrade(config, "0011_transcription_clip_and_queue")
    assert current_revision(engine) == "0011_transcription_clip_and_queue"
    upgrade_to_head(engine, backup_dir)
    assert current_revision(engine) == head_revision()
    with engine.connect() as connection:
        for table in ("library_folders", "library_folder_assignments"):
            assert (
                connection.exec_driver_sql(f"SELECT COUNT(*) FROM {table}").scalar_one()
                == 0
            )
    engine.dispose()


def test_upgrade_adds_tables_only_and_keeps_every_existing_row(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0011_transcription_clip_and_queue")
        connection.exec_driver_sql(
            "INSERT INTO projects VALUES ('p', 'Project', 'now')"
        )
    before = {
        name: {column["name"] for column in inspect(engine).get_columns(name)}
        for name in inspect(engine).get_table_names()
    }
    upgrade_to_head(engine, tmp_path / "backups")
    inspector = inspect(engine)
    # recording_trash comes from 0014, which also runs on the way to the head.
    assert set(inspector.get_table_names()) - set(before) - {"recording_trash"} == {
        "library_folders",
        "library_folder_assignments",
    }
    # plan_version comes from 0015, which also runs on the way to the head.
    later_columns = {"transcription_checkpoints": {"plan_version"}}
    for name, columns in before.items():
        actual = {column["name"] for column in inspector.get_columns(name)}
        assert actual - later_columns.get(name, set()) == columns
    with engine.connect() as connection:
        assert (
            connection.exec_driver_sql("SELECT COUNT(*) FROM projects").scalar_one()
            == 1
        )
    engine.dispose()
