"""Organize library recordings without changing their physical ownership."""

from __future__ import annotations

import unicodedata
from collections.abc import Callable, Mapping, Sequence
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


class FolderTooDeep(ValueError):
    pass


class FolderCycle(ValueError):
    pass


class FolderHasSubfolders(ValueError):
    pass


MAX_FOLDER_DEPTH = 5
"""A top-level folder has depth 1; a course, cut, class and topic need 4."""

# Folder names refuse control characters, so this separator cannot appear in a
# top-level key: a subfolder's key never collides with a top-level one.
_KEY_SEPARATOR = "\x1f"


@dataclass(frozen=True, slots=True)
class LibraryFolder:
    id: UUID
    name: str
    upload_project_id: UUID
    parent_id: UUID | None = None


UNSET: object = object()


class LibraryFoldersStore(Protocol):
    def snapshot(self) -> dict[str, object]: ...
    def create(
        self, folder: LibraryFolder, name_key: str, project: Project
    ) -> None: ...
    def update(
        self, folder_id: UUID, name: str | None, parent: object
    ) -> LibraryFolder: ...
    def delete(self, folder_id: UUID) -> bool: ...
    def adopt(
        self, project_id: UUID, folder_id: UUID, key_of: Callable[[str], str]
    ) -> LibraryFolder: ...
    def merge(self, source_id: UUID, target_id: UUID) -> bool: ...
    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None: ...
    def has_placed_recordings(self, project_id: UUID) -> bool: ...


def _name_key(name: str) -> str:
    return unicodedata.normalize("NFC", name).casefold()


def sibling_key(name: str, parent_id: UUID | None) -> str:
    """Uniqueness key: names are unique among the folders of one parent."""
    key = _name_key(name)
    return key if parent_id is None else f"{parent_id}{_KEY_SEPARATOR}{key}"


def depth_of(parents: Mapping[UUID, UUID | None], folder_id: UUID) -> int:
    """Depth of a folder in a tree given as child -> parent; top level is 1."""
    depth = 1
    current = parents.get(folder_id)
    while current is not None:
        depth += 1
        if depth > len(parents) + 1:
            raise FolderCycle
        current = parents.get(current)
    return depth


def subtree_height(parents: Mapping[UUID, UUID | None], folder_id: UUID) -> int:
    """Levels in a folder's subtree, the folder included."""
    children: dict[UUID, list[UUID]] = {}
    for child, parent in parents.items():
        if parent is not None:
            children.setdefault(parent, []).append(child)
    height = 0
    level = [folder_id]
    while level:
        height += 1
        level = [child for item in level for child in children.get(item, [])]
    return height


def check_parent(
    parents: Mapping[UUID, UUID | None], folder_id: UUID | None, parent_id: UUID | None
) -> None:
    """Refuse a parent that is missing, inside the folder or too deep.

    ``folder_id`` is ``None`` when a new folder is being created.
    """
    if parent_id is None:
        if (
            folder_id is not None
            and subtree_height(parents, folder_id) > MAX_FOLDER_DEPTH
        ):
            raise FolderTooDeep
        return
    if parent_id not in parents:
        raise FolderNotFound
    if folder_id is not None:
        current: UUID | None = parent_id
        while current is not None:
            if current == folder_id:
                raise FolderCycle
            current = parents.get(current)
    height = 1 if folder_id is None else subtree_height(parents, folder_id)
    if depth_of(parents, parent_id) + height > MAX_FOLDER_DEPTH:
        raise FolderTooDeep


@dataclass(frozen=True, slots=True)
class LibraryFolders:
    store: LibraryFoldersStore
    admission: AdmissionGate = field(default_factory=AdmissionGate)

    def snapshot(self) -> dict[str, object]:
        return self.store.snapshot()

    def create(self, name: str, parent_id: UUID | None = None) -> LibraryFolder:
        name = normalize_project_name(name)
        project = Project(name)
        folder = LibraryFolder(uuid4(), name, project.id, parent_id)
        self.store.create(folder, sibling_key(name, parent_id), project)
        return folder

    def rename(self, folder_id: UUID, name: str) -> LibraryFolder:
        return self.update(folder_id, name=name)

    def update(
        self, folder_id: UUID, *, name: str | None = None, parent: object = UNSET
    ) -> LibraryFolder:
        """Rename and/or move a folder; ``parent`` None moves it to the top."""
        if name is not None:
            name = normalize_project_name(name)
        if parent is not UNSET and parent is not None and not isinstance(parent, UUID):
            raise TypeError("parent must be a UUID or None")
        return self.store.update(folder_id, name, parent)

    def delete(self, folder_id: UUID) -> bool:
        """Delete the folder; True when its empty upload project went with it.

        A folder that still has subfolders is refused (``FolderHasSubfolders``).
        """
        return self.store.delete(folder_id)

    def adopt(self, project_id: UUID) -> LibraryFolder:
        """Make an existing project a folder; its loose audios come in."""
        with self.admission.hold():
            return self.store.adopt(project_id, uuid4(), _name_key)

    def merge(self, source_id: UUID, target_id: UUID) -> bool:
        """Move every audio of one folder into another and remove the source folder.

        A source that still has subfolders is refused (``FolderHasSubfolders``).
        """
        with self.admission.hold():
            return self.store.merge(source_id, target_id)

    def assign(self, folder_id: UUID | None, media_ids: Sequence[UUID]) -> None:
        with self.admission.hold():
            self.store.assign(folder_id, media_ids)
