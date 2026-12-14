"""Transcript verification routes (ADR-0014, 4.4): deterministic checks only."""

from __future__ import annotations

from typing import Final, NoReturn
from uuid import UUID

from fastapi import APIRouter, Header, Request, Response
from fastapi.responses import JSONResponse

from voz.application.verification.evaluate import Report
from voz.application.verification.policy import (
    DEFAULT_POLICY_ID,
    MAX_POLICY_BYTES,
    Policy,
    PolicyInvalid,
    parse_policy_text,
)
from voz.application.verification.service import (
    Policies,
    VerificationError,
    VerifyTranscript,
)
from voz.interfaces.api.errors import api_error

ACTION_HEADER: Final = "X-VOZ-Action"
DELETE_VALUE: Final = "delete-policy"
_STATUS: Final = {
    "policy_not_found": 404,
    "transcript_not_found": 404,
    "policy_builtin_readonly": 409,
}


def _raise(error: VerificationError) -> NoReturn:
    raise api_error(_STATUS[error.code], error.code, error.user_message) from None


def report_view(report: Report) -> dict[str, object]:
    return {
        "transcript_id": report.transcript_id,
        "policy": {
            "id": report.policy_id,
            "version": report.policy_version,
            "sha256": report.policy_sha256,
        },
        "result": report.result,
        "counts": dict(report.counts),
        "checks": {"run": list(report.run), "skipped": list(report.skipped)},
        "truncated": report.truncated,
        "findings": [
            {
                "rule_id": finding.rule_id,
                "check": finding.check,
                "severity": finding.severity,
                "code": finding.code,
                "path": finding.path,
                "segment_ids": list(finding.segment_ids),
                "start_ms": finding.start_ms,
                "end_ms": finding.end_ms,
                "measured": finding.measured,
                "limit": finding.limit,
            }
            for finding in report.findings
        ],
    }


def create_verification_router(
    policies: Policies, verify: VerifyTranscript
) -> APIRouter:
    router = APIRouter(prefix="/api")

    def list_policies() -> dict[str, object]:
        return {
            "policies": [
                {
                    "id": policy.id,
                    "version": policy.version,
                    "name": policy.name,
                    "builtin": builtin,
                }
                for policy, builtin in policies.list()
            ]
        }

    def get_policy(policy_id: str) -> dict[str, object]:
        try:
            policy = policies.get(policy_id)
        except VerificationError as error:
            _raise(error)
        return {**policy.to_json(), "builtin": policy.id == DEFAULT_POLICY_ID}

    async def put_policy(policy_id: str, request: Request) -> JSONResponse:
        body = await request.body()
        if len(body) > MAX_POLICY_BYTES:
            raise api_error(
                422,
                "policy_invalid",
                "The policy is not valid.",
                errors=[{"path": "", "code": "too_large"}],
            )
        try:
            policy: Policy = parse_policy_text(
                body.decode("utf-8", errors="replace"), expected_id=policy_id
            )
        except PolicyInvalid as invalid:
            raise api_error(
                422,
                "policy_invalid",
                "The policy is not valid.",
                errors=[{"path": e.path, "code": e.code} for e in invalid.errors],
            ) from None
        try:
            saved = policies.save(policy)
        except VerificationError as error:
            _raise(error)
        return JSONResponse({**saved.to_json(), "builtin": False})

    def delete_policy(
        policy_id: str,
        action: str | None = Header(default=None, alias=ACTION_HEADER),
    ) -> Response:
        if action != DELETE_VALUE:
            raise api_error(
                403,
                "policy_delete_forbidden",
                f"Send the header {ACTION_HEADER}: {DELETE_VALUE}.",
            )
        try:
            policies.delete(policy_id)
        except VerificationError as error:
            _raise(error)
        return Response(status_code=204)

    def get_verification(
        transcript_id: UUID, policy: str = DEFAULT_POLICY_ID
    ) -> dict[str, object]:
        try:
            report = verify.execute(transcript_id, policy)
        except VerificationError as error:
            _raise(error)
        return report_view(report)

    router.add_api_route("/verification/policies", list_policies, methods=["GET"])
    router.add_api_route(
        "/verification/policies/{policy_id}", get_policy, methods=["GET"]
    )
    router.add_api_route(
        "/verification/policies/{policy_id}", put_policy, methods=["PUT"]
    )
    router.add_api_route(
        "/verification/policies/{policy_id}",
        delete_policy,
        methods=["DELETE"],
        status_code=204,
    )
    router.add_api_route(
        "/transcripts/{transcript_id}/verification", get_verification, methods=["GET"]
    )
    return router


__all__ = ["create_verification_router", "report_view"]
