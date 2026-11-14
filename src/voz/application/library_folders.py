"""Organize library recordings without changing their physical ownership."""

from __future__ import annotations

import unicodedata
from collections.abc import Sequence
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

    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None:
        with self.admission.hold():
            self.store.assign(folder_id, media_ids)
