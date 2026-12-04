"""Signed-HTTP helpers for MVP slice acceptance against the real local launcher.

Shared by the API-level system test (NF-T016c) and the browser end-to-end setup (NF-T016d). Every
call goes through the loopback socket with the signed local-demo token; nothing here imports
application internals.
"""

import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx
import pytest

from nexusflow.tests.graph_contracts import composition, loader
from nexusflow.tests.runtime.test_local_launcher_integration import _run

PROFILE_COMMANDS = ("enable-tasks", "enable-mock-fixtures", "enable-graph", "enable-debugger")
PROJECT = composition.PROJECT_ID


def initialize_state(state, commands=PROFILE_COMMANDS):
    """`init`, the requested `enable-*` profiles and a token; returns (organization, headers)."""
    initialized = _run(state, "init")
    assert initialized.returncode == 0, initialized.stderr
    organization = json.loads(initialized.stdout)["organization_id"]
    for command in commands:
        enabled = _run(state, command)
        assert enabled.returncode == 0, (command, enabled.stderr)
    issued = _run(state, "token")
    assert issued.returncode == 0, issued.stderr
    return organization, {"Authorization": "Bearer " + issued.stdout.strip()}


def wait_until(probe: Callable[[], Any], *, timeout: float = 40, interval: float = 0.2):
    deadline = time.monotonic() + timeout
    last: Any = None
    while time.monotonic() < deadline:
        last = probe()
        if last:
            return last
        time.sleep(interval)
    pytest.fail(f"Condition not reached within {timeout}s; last={last}")


@dataclass
class Slice:
    client: httpx.Client
    base: str
    headers: dict[str, str]

    def request(self, method: str, path: str, *, expect: int | set[int] = 200, **kwargs) -> Any:
        response = self.client.request(method, self.base + path, headers=self.headers, **kwargs)
        allowed = {expect} if isinstance(expect, int) else expect
        assert response.status_code in allowed, f"{method} {path}: {response.text}"
        return response.json() if response.content else None

    def rebind(self, client: httpx.Client) -> "Slice":
        return Slice(client, self.base, self.headers)

    def install_fixtures(self) -> dict[str, str]:
        digests: dict[str, str] = {}

        def put(connection_id: str, body: dict[str, Any]) -> str:
            result = self.request(
                "PUT",
                f"/connections/{connection_id}/revisions/v1/mock-fixture",
                expect={200, 201},
                json=body,
            )
            digests[connection_id] = result["fixture_digest"]
            return result["fixture_digest"]

        self.project = composition.slice_project(put)
        return digests

    def save_project(self) -> dict[str, Any]:
        return self.request("POST", "/projects", expect=201, json=self.project)

    def validate(self, content: dict[str, Any]) -> list[dict[str, Any]]:
        return self.request("POST", f"/projects/{PROJECT}/validation", json={"content": content})

    def publish_and_activate(self, runtime_version: str = "graph.v1") -> str:
        release = self.request(
            "POST",
            f"/projects/{PROJECT}/releases",
            expect=201,
            json={"source_revision": 1, "idempotency_key": "slice-release"},
        )
        self.request(
            "POST",
            f"/projects/{PROJECT}/activation",
            json={
                "project_id": PROJECT,
                "release_id": release["release_id"],
                "operation_id": "slice-activate",
                "configuration_revision": "local-v1",
                "expected_revision": 0,
                "runtime_version": runtime_version,
            },
        )
        return release["release_id"]

    def start(self, key: str, amount: int) -> dict[str, Any]:
        return self.request(
            "POST",
            f"/projects/{PROJECT}/executions",
            expect=202,
            json={
                "workflow_id": composition.WORKFLOW_ID,
                "idempotency_key": key,
                "input": {"amount": amount},
            },
        )

    def progress(self, execution_id: str, until: Callable[[dict[str, Any]], bool], timeout=40):
        path = f"/projects/{PROJECT}/executions/{execution_id}/progress"
        return wait_until(
            lambda: (lambda value: value if until(value) else None)(self.request("GET", path)),
            timeout=timeout,
        )

    def status(self, execution_id: str, project: str = PROJECT) -> dict[str, Any]:
        return self.request("GET", f"/projects/{project}/executions/{execution_id}")

    def pending_task(self, execution_id: str) -> dict[str, Any]:
        def probe():
            items = self.request("GET", "/tasks", params={"run_id": execution_id})["items"]
            return items[0] if items else None

        return wait_until(probe, timeout=30, interval=0.1)

    def approve(self, execution_id: str, command_id: str) -> dict[str, Any]:
        task = self.pending_task(execution_id)
        return self.request(
            "POST",
            f"/tasks/{task['task_id']}/decisions",
            json={
                "command_id": command_id,
                "expected_revision": task["revision"],
                "decision": "approve",
            },
        )


def node_states(progress: dict[str, Any]) -> dict[str, str]:
    return {node["node_id"]: node["state"] for node in progress["nodes"]}


GOLDEN_INPUTS = loader.load("inputs.json")
