"""``GET/POST /api/update``: bring a git checkout of V up to the newest ``main``.

The check fetches ``origin`` and compares; the update is a fast-forward only,
so local edits, local commits or another branch are reported, never rewritten.
The new version runs after V is closed and opened again. Like shutdown, the
POST needs a custom header, so a page on another origin cannot trigger it.
"""

from __future__ import annotations

from typing import Protocol

from fastapi import APIRouter, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from voz.infrastructure.self_update import UpdateState, UpdateStatus

UPDATE_HEADER = "X-VOZ-Action"
UPDATE_VALUE = "update"


class SelfUpdate(Protocol):
    def check(self) -> UpdateStatus: ...

    def apply(self) -> UpdateStatus: ...


class UpdateStatusView(BaseModel):
    state: UpdateState
    behind: int
    reason: str | None


def _view(status: UpdateStatus) -> UpdateStatusView:
    return UpdateStatusView(
        state=status.state, behind=status.behind, reason=status.reason
    )


def create_app_update_router(updater: SelfUpdate) -> APIRouter:
    router = APIRouter(prefix="/api", tags=["server"])

    async def check() -> UpdateStatusView:
        return _view(await run_in_threadpool(updater.check))

    async def apply(
        action: str | None = Header(default=None, alias=UPDATE_HEADER),
    ) -> UpdateStatusView:
        if action != UPDATE_VALUE:
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "update_forbidden",
                    "message": f"Send the header {UPDATE_HEADER}: {UPDATE_VALUE}.",
                },
            )
        return _view(await run_in_threadpool(updater.apply))

    router.add_api_route("/update", check, methods=["GET"])
    router.add_api_route("/update", apply, methods=["POST"])
    return router


__all__ = ["UPDATE_HEADER", "UPDATE_VALUE", "create_app_update_router"]
