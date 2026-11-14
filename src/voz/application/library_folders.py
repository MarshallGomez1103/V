"""Organize library recordings without changing their physical ownership."""

from __future__ import annotations

import unicodedata
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Protocol
from uuid import UUID, uuid4

from voz.application.admission import AdmissionGate
from voz.application.projects import normalize_project_name
from voz.domain.entities.project import Project


class FolderNotFound(LookupError):
    pass


class MediaNotFound(LookupError):
    pass


class ProjectNotFound(LookupError):
    pass


class SameFolder(ValueError):
    pass


class FolderNameConflict(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class LibraryFolder:
    id: UUID
    name: str
    upload_project_id: UUID


class LibraryFoldersStore(Protocol):
    def snapshot(self) -> dict[str, object]: ...
    def create(self, folder: LibraryFolder, key: str, project: Project) -> None: ...
    def rename(self, folder_id: UUID, name: str, key: str) -> LibraryFolder: ...
    def delete(self, folder_id: UUID) -> bool: ...
    def adopt(
        self, project_id: UUID, folder_id: UUID, key_of: Callable[[str], str]
    ) -> LibraryFolder: ...
    def merge(self, source_id: UUID, target_id: UUID) -> bool: ...
    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None: ...
    def has_placed_recordings(self, project_id: UUID) -> bool: ...


def _name_key(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


@dataclass(frozen=True, slots=True)
class LibraryFolders:
    store: LibraryFoldersStore
    admission: AdmissionGate = field(default_factory=AdmissionGate)

    def snapshot(self) -> dict[str, object]:
        return self.store.snapshot()

    def create(self, name: str) -> LibraryFolder:
        name = normalize_project_name(name)
        project = Project(name)
        folder = LibraryFolder(uuid4(), name, project.id)
        self.store.create(folder, _name_key(name), project)
        return folder

    def rename(self, folder_id: UUID, name: str) -> LibraryFolder:
        name = normalize_project_name(name)
        return self.store.rename(folder_id, name, _name_key(name))

    def delete(self, folder_id: UUID) -> bool:
        """Delete the folder; True when its empty upload project went with it."""
        return self.store.delete(folder_id)

    def adopt(self, project_id: UUID) -> LibraryFolder:
        """Make an existing project a folder; its loose audios come in."""
        with self.admission.hold():
            return self.store.adopt(project_id, uuid4(), _name_key)

    def merge(self, source_id: UUID, target_id: UUID) -> bool:
        """Move every audio of one folder into another and remove the source folder."""
        with self.admission.hold():
            return self.store.merge(source_id, target_id)

    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None:
        with self.admission.hold():
            self.store.assign(folder_id, media_ids)
