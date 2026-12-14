"""Upgrade and downgrade library subfolders on a populated database."""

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


def _config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(migrations_directory()))
    return config


def test_existing_folders_stay_top_level_and_round_trip(tmp_path: Path) -> None:
    engine = create_sqlite_engine((tmp_path / "voz.db").absolute())
    config = _config()
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "0012_library_folders")
        connection.exec_driver_sql("INSERT INTO projects VALUES ('p', 'P', 'now')")
        connection.exec_driver_sql(
            "INSERT INTO media_assets "
            "(id,project_id,content_sha256,display_name,size_bytes,created_at) "
            "VALUES ('m','p','h','a.wav',1,'now')"
        )
        connection.exec_driver_sql(
            "INSERT INTO library_folders VALUES ('f','Course','course','p')"
        )
        connection.exec_driver_sql(
            "INSERT INTO library_folder_assignments VALUES ('m','f')"
        )
    backups = tmp_path / "backups"
    upgrade_to_head(engine, backups)
    assert current_revision(engine) == head_revision()
    assert any(backups.glob("voz-0012_library_folders-*.sqlite3"))
    with engine.connect() as connection:
        row = connection.exec_driver_sql(
            "SELECT name, name_key, parent_id FROM library_folders"
        ).one()
        assert tuple(row) == ("Course", "course", None)
        assert (
            connection.exec_driver_sql(
                "SELECT folder_id FROM library_folder_assignments"
            ).scalar_one()
            == "f"
        )
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        connection.exec_driver_sql("INSERT INTO projects VALUES ('q', 'Q', 'now')")
        connection.exec_driver_sql(
            "INSERT INTO library_folders VALUES ('g','Cut','f\x1fcut','q','f')"
        )
        command.downgrade(config, "0012_library_folders")
    columns = {item["name"] for item in inspect(engine).get_columns("library_folders")}
    assert "parent_id" not in columns
    with engine.connect() as connection:
        assert (
            connection.exec_driver_sql(
                "SELECT COUNT(*) FROM library_folder_assignments"
            ).scalar_one()
            == 1
        )
        assert (
            connection.exec_driver_sql(
                "SELECT COUNT(*) FROM library_folders"
            ).scalar_one()
            == 2
        )
    engine.dispose()
