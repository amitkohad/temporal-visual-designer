"""Real local launcher acceptance of the composed `graph.v1` slice (NF-T015j, RT-T03q/r).

Real Temporal dev server, real worker, signed local token, real mock fixtures and the real
human-task inbox over a loopback socket; no live HTTP, no live provider and no browser. This is
local-launcher evidence, not production-provider or browser (NF-T016c/d) acceptance.
"""

import json
import time

import pytest

from nexusflow.tests.graph_contracts import composition
from nexusflow.tests.runtime.test_local_launcher_integration import (
    _cli,
    _ports,
    _run,
    _serve,
)

pytestmark = pytest.mark.integration


def _initialized(state, *, graph=True):
    initialized = _run(state, "init")
    assert initialized.returncode == 0, initialized.stderr
    organization = json.loads(initialized.stdout)["organization_id"]
    for command in ("enable-tasks", "enable-mock-fixtures", *(["enable-graph"] if graph else [])):
        enabled = _run(state, command)
        assert enabled.returncode == 0, enabled.stderr
    issued = _run(state, "token")
    assert issued.returncode == 0, issued.stderr
    return organization, {"Authorization": "Bearer " + issued.stdout.strip()}


def _install_slice(client, base, headers):
    def put(connection_id, body):
        response = client.put(
            f"{base}/connections/{connection_id}/revisions/v1/mock-fixture",
            headers=headers,
            json=body,
        )
        assert response.status_code in {200, 201}, response.text
        return response.json()["fixture_digest"]

    project = composition.slice_project(put)
    created = client.post(base + "/projects", headers=headers, json=project)
    assert created.status_code == 201, created.text
    validation = client.post(
        f"{base}/projects/{composition.PROJECT_ID}/validation",
        headers=headers,
        json={"content": project["content"]},
    )
    assert validation.status_code == 200 and validation.json() == [], validation.text
    release = client.post(
        f"{base}/projects/{composition.PROJECT_ID}/releases",
        headers=headers,
        json={"source_revision": 1, "idempotency_key": "slice-release"},
    )
    assert release.status_code == 201, release.text
    return release.json()["release_id"]


def _activate(client, base, headers, release_id, runtime_version="graph.v1"):
    return client.post(
        f"{base}/projects/{composition.PROJECT_ID}/activation",
        headers=headers,
        json={
            "project_id": composition.PROJECT_ID,
            "release_id": release_id,
            "operation_id": "slice-activate-" + runtime_version,
            "configuration_revision": "local-v1",
            "expected_revision": 0,
            "runtime_version": runtime_version,
        },
    )


def _start(client, base, headers, key, amount):
    response = client.post(
        f"{base}/projects/{composition.PROJECT_ID}/executions",
        headers=headers,
        json={
            "workflow_id": composition.WORKFLOW_ID,
            "idempotency_key": key,
            "input": {"amount": amount},
        },
    )
    assert response.status_code == 202, response.text
    return response.json()


def _progress(client, base, headers, execution, *, until, timeout=40):
    url = f"{base}/projects/{composition.PROJECT_ID}/executions/{execution}/progress"
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        response = client.get(url, headers=headers)
        assert response.status_code == 200, response.text
        last = response.json()
        if until(last):
            return last
        time.sleep(0.2)
    pytest.fail(f"Progress did not reach the expected state; last={last}")


def _states(progress):
    return {node["node_id"]: node["state"] for node in progress["nodes"]}


def _approve(client, base, headers, execution, command):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        listed = client.get(base + "/tasks", headers=headers, params={"run_id": execution})
        assert listed.status_code == 200, listed.text
        if listed.json()["items"]:
            (task,) = listed.json()["items"]
            decision = client.post(
                f"{base}/tasks/{task['task_id']}/decisions",
                headers=headers,
                json={
                    "command_id": command,
                    "expected_revision": task["revision"],
                    "decision": "approve",
                },
            )
            assert decision.status_code == 200, decision.text
            return task
        time.sleep(0.1)
    pytest.fail("The graph approval node did not create a human task")


def test_local_graph_slice_runs_survives_restart_and_leaves_proof_runs_unchanged(tmp_path):
    executable = _cli()
    state = tmp_path / "state"
    organization, headers = _initialized(state)
    base = f"/api/v1/organizations/{organization}/environments/dev"
    api_port, temporal_port = _ports()
    log = tmp_path / "launcher.log"
    with _serve(state, executable, api_port, temporal_port, log) as client:
        palette = client.get(base + "/activities", headers=headers)
        assert palette.status_code == 200, palette.text
        assert [item["reference"]["activity_id"] for item in palette.json()] == ["nexus.http.json"]

        # A proof run that predates the graph activation stays on the proof interpreter.
        proof = client.post(
            base + "/projects/welcome/executions",
            headers=headers,
            json={"workflow_id": "welcome", "idempotency_key": "proof-before-graph", "input": {}},
        )
        assert proof.status_code == 202, proof.text
        release_id = _install_slice(client, base, headers)
        # The proof interpreter cannot execute a graph release; activation names it explicitly.
        assert _activate(client, base, headers, release_id, "proof.v1").status_code == 422
        activated = _activate(client, base, headers, release_id)
        assert activated.status_code == 200, activated.text
        assert activated.json()["runtime_version"] == "graph.v1"

        auto = _start(client, base, headers, "auto-run", 50)
        assert _start(client, base, headers, "auto-run", 50) == auto
        done = _progress(
            client,
            base,
            headers,
            auto["execution_id"],
            until=lambda value: value["run_state"] == "completed",
        )
        auto_states = _states(done)
        assert auto_states["fetch"] == "completed" and auto_states["approve"] == "skipped"
        assert done["runtime_version"] == "graph.v1" and done["release_id"] == release_id

        review = _start(client, base, headers, "review-run", 2500)
        waiting = _progress(
            client,
            base,
            headers,
            review["execution_id"],
            until=lambda value: value["run_state"] == "waiting_approval",
        )
        assert _states(waiting)["approve"] == "waiting_approval"
        snapshot = client.get(
            f"{base}/projects/{composition.PROJECT_ID}/executions/{review['execution_id']}",
            headers=headers,
        )
        assert snapshot.status_code == 200, snapshot.text
        assert snapshot.json()["runtime_version"] == "graph.v1"

        missing = client.get(
            f"{base}/projects/welcome/executions/{proof.json()['execution_id']}/progress",
            headers=headers,
        )
        assert missing.status_code == 404
        unauthenticated = client.get(
            f"{base}/projects/{composition.PROJECT_ID}/executions/{review['execution_id']}/progress"
        )
        assert unauthenticated.status_code == 401

    # In-flight approval, closed runs and idempotent starts survive a launcher restart.
    with _serve(state, executable, api_port, temporal_port, log) as client:
        assert _start(client, base, headers, "review-run", 2500) == review
        again = _progress(
            client,
            base,
            headers,
            review["execution_id"],
            until=lambda value: value["run_state"] == "waiting_approval",
        )
        assert _states(again)["approve"] == "waiting_approval"
        closed = _progress(
            client,
            base,
            headers,
            auto["execution_id"],
            until=lambda value: value["run_state"] == "completed",
        )
        assert closed["nodes"] == done["nodes"]

        _approve(client, base, headers, review["execution_id"], "approve-slice")
        finished = _progress(
            client,
            base,
            headers,
            review["execution_id"],
            until=lambda value: value["run_state"] == "completed",
        )
        states = _states(finished)
        assert states["fetch"] == states["audit"] == states["approve"] == "completed"
        assert states["done"] == "completed" and states["stopped"] != "completed"
        status = client.get(
            f"{base}/projects/{composition.PROJECT_ID}/executions/{review['execution_id']}",
            headers=headers,
        )
        assert status.json()["state"] == "completed"
        assert (
            client.get(
                f"{base}/projects/welcome/executions/{proof.json()['execution_id']}",
                headers=headers,
            ).json()["state"]
            == "completed"
        )
    text = log.read_text("utf-8", errors="replace")
    assert headers["Authorization"].split(" ")[1] not in text


def test_without_enable_graph_the_launcher_refuses_graph_activation(tmp_path):
    executable = _cli()
    state = tmp_path / "state"
    organization, headers = _initialized(state, graph=False)
    base = f"/api/v1/organizations/{organization}/environments/dev"
    api_port, temporal_port = _ports()
    with _serve(state, executable, api_port, temporal_port, tmp_path / "launcher.log") as client:
        release_id = _install_slice(client, base, headers)
        refused = _activate(client, base, headers, release_id)
        assert refused.status_code == 422, refused.text
        current = client.get(
            f"{base}/projects/{composition.PROJECT_ID}/activation", headers=headers
        )
        assert current.json()["release_id"] is None


@pytest.mark.parametrize("missing", ["graph-starts.db", "graph-runtime.json"])
def test_missing_graph_state_fails_closed_without_recreation(tmp_path, missing):
    _cli()
    state = tmp_path / "state"
    _initialized(state)
    removed = state / missing
    removed.unlink()
    api_port, temporal_port = _ports()
    served = _run(
        state,
        "serve",
        "--api-port",
        str(api_port),
        "--temporal-port",
        str(temporal_port),
        "--temporal-cli",
        _cli(),
    )
    assert served.returncode != 0
    assert not removed.exists()
