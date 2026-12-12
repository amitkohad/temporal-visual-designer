"""Local BindingRevision store: immutability, isolation, secrets, authorization."""

from __future__ import annotations

import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest

from nexusflow.contracts.models import Scope
from nexusflow.modules.package_promotion.binding_types import BindingRevisionWrite
from nexusflow.modules.package_promotion.bindings import BindingService, SQLiteBindingRepository
from nexusflow.modules.package_promotion.types import ActivationError

SCOPE = Scope(organization_id="org", environment_id="uat")


class Authorization:
    def __init__(self) -> None:
        self.calls: list[tuple[object, ...]] = []
        self.allowed = True

    def authorize(self, scope, permission, resource):
        self.calls.append((scope, permission, resource))
        if not self.allowed:
            raise ActivationError("forbidden", "Denied")
        return "actor"


def write(
    *,
    name: str = "approvals-http",
    connection_id: str = "uat-approvals",
    secret_reference: str | None = "kv-bearer",
) -> BindingRevisionWrite:
    entry = {
        "declaration_name": name,
        "connector_kind": "http",
        "connection_id": connection_id,
        "connection_revision": "v1",
        "secret_reference": secret_reference,
    }
    return BindingRevisionWrite.model_validate({"connections": (entry,)})


def test_retry_restart_isolation_and_pagination(tmp_path):
    path = tmp_path / "bindings.db"
    repo = SQLiteBindingRepository(path, maximum_revisions_per_project=2)
    first = repo.put(SCOPE, "project", "v1", write(), "first")
    assert repo.put(SCOPE, "project", "v1", write(), "second") == first
    repo.put(SCOPE, "project", "v2", write(name="other-http", connection_id="other"), "actor")
    page = repo.list(SCOPE, "project", limit=1)
    assert page.items[0].binding_revision == "v2"
    assert repo.list(SCOPE, "project", before_revision=page.next_before_revision).items == (first,)
    with pytest.raises(ActivationError, match="immutable"):
        repo.put(
            SCOPE,
            "project",
            "v1",
            write(secret_reference="different-ref"),
            "actor",
        )
    with pytest.raises(ActivationError, match="quota"):
        repo.put(SCOPE, "project", "v3", write(name="third"), "actor")
    assert repo.put(SCOPE, "project", "v1", write(), "third") == first
    repo.close()
    repo = SQLiteBindingRepository(path)
    record = repo.get(SCOPE, "project", "v1")
    assert record.metadata == first
    assert record.write.connections[0].secret_reference == "kv-bearer"
    for scope, project in [
        (Scope(organization_id="other", environment_id="uat"), "project"),
        (Scope(organization_id="org", environment_id="prod"), "project"),
        (SCOPE, "other"),
    ]:
        with pytest.raises(ActivationError) as error:
            repo.get(scope, project, "v1")
        assert error.value.code == "not_found"
    repo.close()


def test_concurrent_connections_retry_and_quota(tmp_path):
    path = tmp_path / "bindings.db"
    repositories = [
        SQLiteBindingRepository(path, maximum_revisions_per_project=1) for _ in range(2)
    ]
    with ThreadPoolExecutor(2) as pool:
        receipts = list(
            pool.map(lambda repo: repo.put(SCOPE, "p", "r", write(), "actor"), repositories)
        )
    assert receipts[0] == receipts[1]
    for repo in repositories:
        repo.close()


def test_rejects_embedded_secret_fields():
    from nexusflow.modules.package_promotion.binding_types import assert_no_secret_values

    repo = SQLiteBindingRepository(":memory:")
    hostile = write().model_dump(mode="json")
    hostile["connections"][0]["password"] = "nope"
    with pytest.raises(ValueError, match="secret fields"):
        assert_no_secret_values(hostile)
    assert repo.list(SCOPE, "p").items == ()
    repo.close()


def test_service_authorizes_fresh_and_returns_only_metadata():
    repo = SQLiteBindingRepository(":memory:")
    auth = Authorization()
    service = BindingService(repo, auth)
    metadata = service.put(SCOPE, "p", "r", write())
    assert service.get(SCOPE, "p", "r") == metadata
    assert service.list(SCOPE, "p").items == (metadata,)
    dumped = metadata.model_dump()
    assert "connections" not in dumped
    assert "secret_reference" not in dumped
    assert len(auth.calls) == 3
    assert all(call[1:] == ("connection.manage", "bindings") for call in auth.calls)
    auth.allowed = False
    with pytest.raises(ActivationError) as error:
        service.get(SCOPE, "p", "r")
    assert error.value.code == "forbidden"
    auth.allowed = True
    repo.close()
    with pytest.raises(ActivationError) as error:
        service.get(SCOPE, "p", "r")
    assert error.value.code == "unavailable"


def test_corruption_fails_closed(tmp_path):
    path = tmp_path / "bindings.db"
    repo = SQLiteBindingRepository(path)
    repo.put(SCOPE, "p", "r", write(), "actor")
    with sqlite3.connect(path) as db:
        db.execute("UPDATE binding_revisions SET bindings_json=?", ('{"connections":[]}',))
    with pytest.raises(OSError, match="unavailable"):
        repo.get(SCOPE, "p", "r")
    repo.close()


def test_distinct_concurrent_revisions_respect_atomic_quota(tmp_path):
    path = tmp_path / "bindings.db"
    repositories = [
        SQLiteBindingRepository(path, maximum_revisions_per_project=1) for _ in range(2)
    ]

    def attempt(pair):
        index, repo = pair
        try:
            return repo.put(SCOPE, "p", f"r{index}", write(name=f"c{index}"), "actor")
        except ActivationError as error:
            return error.code

    with ThreadPoolExecutor(2) as pool:
        outcomes = list(pool.map(attempt, enumerate(repositories)))
    assert sum(outcome == "conflict" for outcome in outcomes) == 1
    assert len(repositories[0].list(SCOPE, "p").items) == 1
    for repo in repositories:
        repo.close()


def test_runtime_checkable_port():
    from nexusflow.modules.package_promotion.binding_types import BindingRepositoryPort

    repo = SQLiteBindingRepository(":memory:")
    assert isinstance(repo, BindingRepositoryPort)
    repo.close()
