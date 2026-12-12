"""Operator helper: live Microsoft JWKS + Graph client_credentials smoke.

Requires NEXUSFLOW_ENTRA_TENANT_ID, NEXUSFLOW_ENTRA_GRAPH_CLIENT_ID, and
NEXUSFLOW_ENTRA_GRAPH_CLIENT_SECRET. Never prints secrets or access tokens.
Does not claim SPA/MSAL SSO, Hosted Dev Entra bootstrap, or revocation.
"""

from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import urllib.error
import urllib.request
from collections.abc import Mapping
from typing import Any
from uuid import UUID

from nexusflow.modules.identity_environments.entra_adapters import (
    ClientCredentialsTokenProvider,
    MicrosoftGraphGroupResolver,
    MicrosoftJwksSigningKeys,
)
from nexusflow.modules.identity_environments.entra_http import (
    AllowlistedJsonHttpGet,
    EntraHttpError,
)


class EntraGraphSmokeError(Exception):
    """Safe smoke status without provider secrets or token material."""


def _uuid(value: str, *, label: str) -> str:
    try:
        if str(UUID(value)) != value.lower():
            raise ValueError
    except ValueError as error:
        raise EntraGraphSmokeError(f"{label} must be a canonical UUID") from error
    return value.lower()


def _require_env(environ: Mapping[str, str], name: str) -> str:
    value = environ.get(name, "").strip()
    if not value:
        raise EntraGraphSmokeError(f"Missing required environment variable {name}")
    return value


def _http_error_summary(url: str, token: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
        method="GET",
    )
    try:
        urllib.request.urlopen(request, timeout=15, context=ssl.create_default_context())
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")[:400]
        summary: dict[str, Any] = {"http_status": error.code}
        try:
            parsed = json.loads(body)
        except json.JSONDecodeError:
            summary["body_prefix"] = body[:120]
            return summary
        err_obj = parsed.get("error") if isinstance(parsed, dict) else None
        if isinstance(err_obj, dict):
            summary["graph_code"] = err_obj.get("code")
            summary["graph_message"] = err_obj.get("message")
        else:
            summary["body_prefix"] = body[:120]
        return summary
    except Exception as error:  # noqa: BLE001 — operator smoke boundary
        return {"followup_error": type(error).__name__}
    return {"http_status": 200}


def run_graph_smoke(
    *,
    environ: Mapping[str, str] | None = None,
    probe_group_id: str | None = None,
    probe_user_id: str | None = None,
    attempt_resolver: bool = True,
) -> int:
    env = environ if environ is not None else dict(os.environ)
    tenant = _uuid(_require_env(env, "NEXUSFLOW_ENTRA_TENANT_ID"), label="tenant id")
    client_id = _uuid(_require_env(env, "NEXUSFLOW_ENTRA_GRAPH_CLIENT_ID"), label="graph client id")
    secret = _require_env(env, "NEXUSFLOW_ENTRA_GRAPH_CLIENT_SECRET")
    if len(secret) > 4096:
        raise EntraGraphSmokeError("Graph client secret exceeds bound")

    evidence: dict[str, Any] = {
        "tenant_id": tenant,
        "graph_client_id": client_id,
        "spa_authors_configured": bool(env.get("NEXUSFLOW_ENTRA_SPA_CLIENT_ID", "").strip()),
        "author_oids_configured": bool(env.get("NEXUSFLOW_ENTRA_AUTHOR_OBJECT_IDS", "").strip()),
        "assignee_groups_configured": bool(
            env.get("NEXUSFLOW_ENTRA_ASSIGNEE_GROUP_IDS", "").strip()
        ),
    }

    jwks = MicrosoftJwksSigningKeys().jwks(tenant)
    keys = jwks.get("keys")
    if not isinstance(keys, list) or not keys:
        raise EntraGraphSmokeError("JWKS response contained no keys")
    evidence["jwks"] = {
        "ok": True,
        "key_count": len(keys),
        "url": f"https://login.microsoftonline.com/{tenant}/discovery/v2.0/keys",
    }

    provider = ClientCredentialsTokenProvider(client_id=client_id, client_secret=secret)
    token = provider.access_token(tenant)
    if not token or len(token) > 16_384:
        raise EntraGraphSmokeError("Graph access token missing or unbounded")
    evidence["client_credentials"] = {
        "ok": True,
        "token_acquired": True,
        "token_len": len(token),
    }

    http = AllowlistedJsonHttpGet(
        allowed_hosts=frozenset({"graph.microsoft.com"}),
        timeout_seconds=15,
    )
    groups_url = "https://graph.microsoft.com/v1.0/groups?$top=5&$select=id,displayName"
    try:
        groups_payload = http.get_json(groups_url, headers={"Authorization": f"Bearer {token}"})
    except EntraHttpError as error:
        summary = _http_error_summary(groups_url, token)
        raise EntraGraphSmokeError(f"Graph groups list failed: {summary or error}") from None
    values = groups_payload.get("value")
    if not isinstance(values, list):
        raise EntraGraphSmokeError("Graph groups list was not a value array")
    sample_groups: list[dict[str, str]] = []
    for row in values[:5]:
        if isinstance(row, dict) and isinstance(row.get("id"), str):
            entry = {"id": row["id"]}
            name = row.get("displayName")
            if isinstance(name, str):
                entry["displayName"] = name
            sample_groups.append(entry)
    evidence["groups_list"] = {
        "ok": True,
        "count": len(values),
        "has_next_link": bool(groups_payload.get("@odata.nextLink")),
        "sample": sample_groups,
    }

    group_id = probe_group_id
    user_id = probe_user_id
    if group_id is None and sample_groups:
        group_id = sample_groups[0]["id"]
    if group_id is not None:
        group_id = _uuid(group_id, label="probe group id")
        members_url = f"https://graph.microsoft.com/v1.0/groups/{group_id}/members?$top=5"
        try:
            members_payload = http.get_json(
                members_url, headers={"Authorization": f"Bearer {token}"}
            )
        except EntraHttpError as error:
            summary = _http_error_summary(members_url, token)
            raise EntraGraphSmokeError(f"Graph group members failed: {summary or error}") from None
        members = members_payload.get("value")
        if not isinstance(members, list):
            raise EntraGraphSmokeError("Graph group members was not a value array")
        user_ids: list[str] = []
        for item in members:
            if (
                isinstance(item, dict)
                and item.get("@odata.type") == "#microsoft.graph.user"
                and isinstance(item.get("id"), str)
            ):
                user_ids.append(item["id"])
        evidence["group_members"] = {
            "ok": True,
            "group_id": group_id,
            "member_count_page": len(members),
            "has_next_link": bool(members_payload.get("@odata.nextLink")),
            "user_ids": user_ids[:5],
        }
        if user_id is None and user_ids:
            user_id = user_ids[0]
        if user_id is not None:
            user_id = _uuid(user_id, label="probe user id")
            ref_url = f"https://graph.microsoft.com/v1.0/groups/{group_id}/members/{user_id}/$ref"
            request = urllib.request.Request(
                ref_url,
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
                method="GET",
            )
            try:
                with urllib.request.urlopen(
                    request, timeout=15, context=ssl.create_default_context()
                ) as response:
                    status = getattr(response, "status", 200)
                    evidence["group_member_ref"] = {
                        "ok": status == 200,
                        "group_id": group_id,
                        "user_id": user_id,
                        "http_status": status,
                    }
            except urllib.error.HTTPError as error:
                evidence["group_member_ref"] = {
                    "ok": False,
                    "group_id": group_id,
                    "user_id": user_id,
                    "http_status": error.code,
                }

    if attempt_resolver and user_id is not None:
        resolver = MicrosoftGraphGroupResolver(provider)
        try:
            resolved = resolver.groups(tenant, user_id)
            evidence["production_resolver"] = {
                "ok": True,
                "user_id": user_id,
                "group_count": len(resolved),
                "includes_probe_group": group_id in resolved if group_id else None,
            }
        except RuntimeError as error:
            probe_url = (
                f"https://graph.microsoft.com/v1.0/users/{user_id}/"
                "transitiveMemberOf/microsoft.graph.group?$select=id"
            )
            evidence["production_resolver"] = {
                "ok": False,
                "user_id": user_id,
                "error": str(error),
                "probe": _http_error_summary(probe_url, token),
                "note": (
                    "MicrosoftGraphGroupResolver uses user transitiveMemberOf; "
                    "GroupMember.Read.All alone may only authorize group-centric "
                    "membership reads in some tenants"
                ),
            }

    evidence["gaps"] = {
        "spa_msal_sso": "requires NEXUSFLOW_ENTRA_SPA_CLIENT_ID / API audience / author OIDs",
        "hosted_dev_bootstrap": "requires NEXUSFLOW_ENTRA_ORGANIZATION_ID and full pilot config",
        "live_revocation": "GroupMember.Read.All is read-only; deny-after-revoke not exercised",
        "overage_accept": (
            "resolver fail-closes on @odata.nextLink; no overage paging acceptance claim"
        ),
    }

    print(json.dumps(evidence, indent=2, sort_keys=True))
    if evidence.get("jwks", {}).get("ok") and evidence.get("client_credentials", {}).get("ok"):
        if evidence.get("groups_list", {}).get("ok"):
            print(
                "Live JWKS + Graph client_credentials + group list OK (secrets not printed).",
                file=sys.stderr,
            )
            if evidence.get("production_resolver", {}).get("ok") is False:
                print(
                    "Production transitiveMemberOf resolver did not pass; "
                    "see evidence.production_resolver.",
                    file=sys.stderr,
                )
                return 0
            return 0
    raise EntraGraphSmokeError("Smoke did not reach a successful Graph boundary")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Live Entra JWKS + Graph app-only smoke. Requires tenant + Graph client "
            "id/secret env vars. Does not invent SPA tokens or claim revocation."
        )
    )
    parser.add_argument(
        "--probe-group-id",
        default=None,
        help="Optional group object id for members / membership-ref checks",
    )
    parser.add_argument(
        "--probe-user-id",
        default=None,
        help="Optional user object id for membership-ref + production resolver probe",
    )
    parser.add_argument(
        "--skip-resolver",
        action="store_true",
        help="Skip MicrosoftGraphGroupResolver transitiveMemberOf probe",
    )
    args = parser.parse_args(argv)
    try:
        return run_graph_smoke(
            probe_group_id=args.probe_group_id,
            probe_user_id=args.probe_user_id,
            attempt_resolver=not args.skip_resolver,
        )
    except EntraGraphSmokeError as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
