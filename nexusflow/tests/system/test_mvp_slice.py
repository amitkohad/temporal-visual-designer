"""NF-T016c: API-level MVP slice acceptance on the real local launcher.

Signed local-demo token over a loopback socket, real SQLite stores, a real Temporal dev server and
worker, real persistent mock fixtures and the real managed-approval task inbox. No network egress
and no browser. Local-demo composition only: this is not Entra, production-provider or browser
(NF-T016d) acceptance.
"""

import json
import time

import jwt
import pytest

from nexusflow.apps.local_bootstrap import AUDIENCE, CLIENT_ID, TENANT_ID
from nexusflow.contracts import Scope
from nexusflow.modules.identity_environments.repository import SQLiteIdentityRepository
from nexusflow.modules.identity_environments.types import Grant
from nexusflow.tests.graph_contracts import composition, loader
from nexusflow.tests.runtime.test_local_launcher_integration import _cli, _ports, _serve
from nexusflow.tests.system.slice_support import (
    GOLDEN_INPUTS,
    PROJECT,
    Slice,
    initialize_state,
    node_states,
    wait_until,
)

FOREIGN_USER = "44444444-4444-4444-8444-444444444444"

pytestmark = pytest.mark.integration

GOLDEN_EVENTS = loader.load("expected_debug_events.json")
API_SAMPLES = loader.load("api_responses.json")
REVIEW_STATES = {
    "start": "completed",
    "fetch": "completed",
    "route": "completed",
    "fork": "completed",
    "approve": "completed",
    "audit": "completed",
    "join": "completed",
    "done": "completed",
    "stopped": "skipped",
}


def session(tmp_path):
    executable = _cli()
    state = tmp_path / "state"
    organization, headers = initialize_state(state)
    base = f"/api/v1/organizations/{organization}/environments/dev"
    api_port, temporal_port = _ports()
    return state, executable, base, headers, api_port, temporal_port, tmp_path / "launcher.log"


def test_slice_routes_restart_and_proof_run_through_signed_http(tmp_path):
    state, executable, base, headers, api_port, temporal_port, log = session(tmp_path)
    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = Slice(client, base, headers)
        # An old proof.v1 run, started before any graph activation.
        old = slice_.request(
            "POST",
            "/projects/welcome/executions",
            expect=202,
            json={"workflow_id": "welcome", "idempotency_key": "old-proof-run", "input": {}},
        )

        digests = slice_.install_fixtures()
        assert set(digests) == {"hr-api", "audit-api"}
        assert slice_.save_project()["project_id"] == PROJECT

        # Validation: the golden graph is clean; every invalid variant is rejected with its
        # located error codes.
        assert slice_.validate(slice_.project["content"]) == []
        expected = loader.load("invalid/expected.json")
        for name in loader.invalid_names():
            issues = slice_.validate(loader.load(f"invalid/{name}.json")["content"])
            found = {(item["code"], item["path"]) for item in issues}
            for wanted in expected[name]["issues"]:
                assert (wanted["code"], wanted["path"]) in found, (name, found)

        palette = slice_.request("GET", "/activities")
        assert [item["reference"]["activity_id"] for item in palette] == ["nexus.http.json"]

        release_id = slice_.publish_and_activate()
        activation = slice_.request("GET", f"/projects/{PROJECT}/activation")
        assert (
            activation["runtime_version"] == "graph.v1" and activation["release_id"] == release_id
        )

        # Decision route `auto`: HTTP mock runs, the approval branch is never taken.
        auto = slice_.start("auto-run", GOLDEN_INPUTS["auto"]["amount"])
        assert slice_.start("auto-run", GOLDEN_INPUTS["auto"]["amount"]) == auto
        done = slice_.progress(auto["execution_id"], lambda p: p["run_state"] == "completed")
        auto_states = node_states(done)
        assert auto_states["fetch"] == "completed" and auto_states["route"] == "completed"
        assert {auto_states[n] for n in ("fork", "approve", "audit", "join")} == {"skipped"}
        assert any(n["route_port"] == "auto" for n in done["nodes"] if n["node_id"] == "route")

        # Decision route `review`: fork, one managed approval, HTTP mock on the other branch.
        review = slice_.start("review-run", GOLDEN_INPUTS["review"]["amount"])
        waiting = slice_.progress(
            review["execution_id"],
            lambda p: (
                p["run_state"] == "waiting_approval" and node_states(p).get("audit") == "completed"
            ),
        )
        assert node_states(waiting)["approve"] == "waiting_approval"
        assert any(n["route_port"] == "review" for n in waiting["nodes"] if n["node_id"] == "route")
        assert slice_.status(review["execution_id"])["state"] != "completed"
        task = slice_.pending_task(review["execution_id"])
        assert task["status"] == "pending"

    # Launcher restart mid-run: the waiting run, its task and the closed run survive.
    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = slice_.rebind(client)
        assert slice_.start("review-run", GOLDEN_INPUTS["review"]["amount"]) == review
        assert slice_.pending_task(review["execution_id"])["task_id"] == task["task_id"]
        again = slice_.progress(
            review["execution_id"], lambda p: p["run_state"] == "waiting_approval"
        )
        assert node_states(again)["approve"] == "waiting_approval"
        assert slice_.progress(auto["execution_id"], lambda p: True)["nodes"] == done["nodes"]

        decided = slice_.approve(review["execution_id"], "approve-slice")
        assert decided["status"] == "approved"
        finished = slice_.progress(review["execution_id"], lambda p: p["run_state"] == "completed")
        assert node_states(finished) == REVIEW_STATES
        assert slice_.status(review["execution_id"])["state"] == "completed"

        # Unauthenticated, foreign-environment and proof reads are refused.
        anonymous = client.get(
            f"{base}/projects/{PROJECT}/executions/{review['execution_id']}/progress"
        )
        assert anonymous.status_code == 401
        uat = client.get(
            f"{base.replace('/dev', '/uat')}/projects/{PROJECT}/executions/"
            f"{review['execution_id']}/progress",
            headers=headers,
        )
        assert uat.status_code == 403
        proof = client.get(
            f"{base}/projects/welcome/executions/{old['execution_id']}/progress", headers=headers
        )
        assert proof.status_code == 404
        wait_until(lambda: slice_.status(old["execution_id"], "welcome")["state"] == "completed")
    assert headers["Authorization"].split(" ")[1] not in log.read_text("utf-8", errors="replace")


def test_dev_debug_session_steps_the_slice_and_matches_the_golden_events(tmp_path):
    state, executable, base, headers, api_port, temporal_port, log = session(tmp_path)
    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = Slice(client, base, headers)
        slice_.install_fixtures()
        slice_.save_project()
        release_id = slice_.publish_and_activate()
        sessions = f"/projects/{PROJECT}/debug-sessions"

        started = slice_.request("POST", sessions, expect=202, json=_debug_body())
        sid = started["session_id"]
        retried = slice_.request("POST", sessions, expect=202, json=_debug_body())
        assert retried["session_id"] == sid

        def paused_at(node_id):
            def probe():
                status = slice_.request("GET", f"{sessions}/{sid}")
                snapshot = status["snapshot"]
                if snapshot["state"] == "paused" and snapshot["node_id"] == node_id:
                    return status

            return wait_until(probe)

        def command(node_id, action="step_over"):
            current = paused_at(node_id)
            slice_.request(
                "POST",
                f"{sessions}/{sid}/commands",
                json={
                    "command_id": f"{action}-{node_id}",
                    "node_id": node_id,
                    "action": action,
                    "expected_revision": current["snapshot"]["revision"],
                },
            )

        for node_id in ("fetch", "route", "approve"):
            command(node_id)
        mid = paused_at("audit")
        # The graph-specific frontier survives response serialization.
        assert mid["frontier"] == API_SAMPLES["debug_status"]["frontier"]
        assert mid["snapshot"]["runtime_version"] == "graph.v1"
        assert mid["snapshot"]["completed_nodes"] == ["fetch", "fork", "route", "start"]
        reconnect = slice_.request("GET", f"{sessions}/{sid}/reconnect")
        assert reconnect["frontier"] == mid["frontier"]

        route = slice_.request("GET", f"{sessions}/{sid}/steps/route/route")
        assert route["port"] == "review" and route["rule_index"] == 1
        slice_.request("GET", f"{sessions}/{sid}/steps/fetch/route", expect=409)
        output = slice_.request("GET", f"{sessions}/{sid}/steps/fetch/output")
        assert output["values"]["status_code"] == 200
        assert output["values"]["execution_mode"] == "mock"
        literal = slice_.request("GET", f"{sessions}/{sid}/steps/fetch/input")
        assert literal["values"] == {} and literal["redacted_paths"] == [""]
        assert slice_.request("GET", f"{sessions}/{sid}/inputs")["redacted_paths"] is not None

        command("audit")
        wait_until(
            lambda: (
                slice_.request("GET", f"{sessions}/{sid}")["snapshot"]["state"]
                == "waiting_approval"
            )
        )
        slice_.approve(started["execution_id"], "approve-debug")
        final = wait_until(
            lambda: (lambda s: s if s["snapshot"]["state"] == "completed" else None)(
                slice_.request("GET", f"{sessions}/{sid}")
            )
        )
        assert final["frontier"]["next_node_id"] == "" and final["frontier"]["queued"] == []

        streamed, after = [], 0
        while True:
            page = slice_.request("GET", f"{sessions}/{sid}/events", params={"after": after})
            streamed.extend(page["events"])
            after = page["next_after"]
            if not page["has_more"]:
                break
        assert streamed == GOLDEN_EVENTS["events"]

        # DB-A2: UAT/Prod targets and a foreign Dev author cannot read or inspect the session;
        # draft debugging never publishes or activates a different release.
        for environment in ("uat", "prod"):
            assert (
                client.get(
                    f"{base.replace('/dev', '/' + environment)}{sessions}/{sid}",
                    headers=headers,
                ).status_code
                == 403
            )
        organization = base.split("/")[4]
        foreign = _foreign_author_headers(state, organization)
        assert client.get(f"{base}{sessions}/{sid}", headers=foreign).status_code == 403
        assert client.get(f"{base}{sessions}/{sid}/reconnect", headers=foreign).status_code == 403
        assert (
            client.get(f"{base}{sessions}/{sid}/steps/route/route", headers=foreign).status_code
            == 403
        )
        activation = slice_.request("GET", f"/projects/{PROJECT}/activation")
        assert activation["release_id"] == release_id
        auto = slice_.start("auto-after-debug", GOLDEN_INPUTS["auto"]["amount"])
        slice_.progress(auto["execution_id"], lambda p: p["run_state"] == "completed")
    assert headers["Authorization"].split(" ")[1] not in log.read_text("utf-8", errors="replace")


def test_dev_debug_pause_survives_launcher_restart(tmp_path):
    """DB-T05n / DB-A3: paused graph.v1 debug state survives signed-host restart without an extra step."""
    state, executable, base, headers, api_port, temporal_port, log = session(tmp_path)
    sessions = f"/projects/{PROJECT}/debug-sessions"
    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = Slice(client, base, headers)
        slice_.install_fixtures()
        slice_.save_project()
        slice_.publish_and_activate()
        started = slice_.request("POST", sessions, expect=202, json=_debug_body())
        sid = started["session_id"]

        def paused_at(node_id):
            def probe():
                status = slice_.request("GET", f"{sessions}/{sid}")
                snapshot = status["snapshot"]
                if snapshot["state"] == "paused" and snapshot["node_id"] == node_id:
                    return status

            return wait_until(probe)

        before = paused_at("fetch")
        frontier = before["frontier"]
        revision = before["snapshot"]["revision"]

    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = Slice(client, base, headers)
        after = wait_until(
            lambda: (
                lambda status: (
                    status
                    if status["snapshot"]["state"] == "paused"
                    and status["snapshot"]["node_id"] == "fetch"
                    else None
                )
            )(slice_.request("GET", f"{sessions}/{sid}"))
        )
        assert after["frontier"] == frontier
        assert after["snapshot"]["revision"] == revision
        # Resending the step command after restart must not advance past the next gate twice.
        slice_.request(
            "POST",
            f"{sessions}/{sid}/commands",
            json={
                "command_id": "step-fetch-after-restart",
                "node_id": "fetch",
                "action": "step_over",
                "expected_revision": revision,
            },
        )
        next_pause = wait_until(
            lambda: (
                lambda status: (
                    status
                    if status["snapshot"]["state"] == "paused"
                    and status["snapshot"]["node_id"] == "route"
                    else None
                )
            )(slice_.request("GET", f"{sessions}/{sid}"))
        )
        assert next_pause["snapshot"]["revision"] == revision + 1
        duplicate = slice_.request(
            "POST",
            f"{sessions}/{sid}/commands",
            json={
                "command_id": "step-fetch-after-restart",
                "node_id": "fetch",
                "action": "step_over",
                "expected_revision": revision,
            },
        )
        assert duplicate["command_id"] == "step-fetch-after-restart"
        still = slice_.request("GET", f"{sessions}/{sid}")
        assert still["snapshot"]["node_id"] == "route"
        assert still["snapshot"]["revision"] == revision + 1
    assert headers["Authorization"].split(" ")[1] not in log.read_text("utf-8", errors="replace")


def _foreign_author_headers(state, organization: str):
    """Mint a second Dev business_author token against the same local-demo installation."""
    repository = SQLiteIdentityRepository(state / "identity.db")
    try:
        repository.add_membership(organization, TENANT_ID, "user", FOREIGN_USER)
        repository.save_grant(
            Grant(
                "foreign-author",
                Scope(organization_id=organization, environment_id="dev"),
                TENANT_ID,
                "user",
                FOREIGN_USER,
                "business_author",
            ),
            expected_revision=0,
        )
    finally:
        repository.close()
    now = int(time.time())
    installation_id = json.loads((state / "settings.json").read_text())["installation_id"]
    token = jwt.encode(
        {
            "tid": TENANT_ID,
            "oid": FOREIGN_USER,
            "sub": FOREIGN_USER,
            "ver": "2.0",
            "aud": AUDIENCE,
            "iss": f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
            "azp": CLIENT_ID,
            "scp": "access_as_user",
            "iat": now,
            "nbf": now,
            "exp": now + 3600,
            "groups": [],
        },
        (state / "private-key.pem").read_bytes(),
        algorithm="RS256",
        headers={"kid": installation_id},
    )
    return {"Authorization": "Bearer " + token}


def _debug_body():
    return {
        "operation_id": "debug-slice-1",
        "source_revision": 1,
        "workflow_id": composition.WORKFLOW_ID,
        "configuration_revision": "local-v1",
        "input": GOLDEN_INPUTS["review"],
        "breakpoints": [],
        "mode": "real",
        "runtime_version": "graph.v1",
    }


def test_slice_refuses_graph_activation_when_a_fixture_pin_is_wrong(tmp_path):
    state, executable, base, headers, api_port, temporal_port, log = session(tmp_path)
    with _serve(state, executable, api_port, temporal_port, log) as client:
        slice_ = Slice(client, base, headers)
        slice_.install_fixtures()
        nodes = slice_.project["content"]["workflows"][0]["nodes"]
        fetch = next(node for node in nodes if node["node_id"] == "fetch")
        fetch["input_mapping"]["fixture_digest"] = "sha256:" + "0" * 64
        slice_.save_project()
        release = slice_.request(
            "POST",
            f"/projects/{PROJECT}/releases",
            expect=201,
            json={"source_revision": 1, "idempotency_key": "slice-release"},
        )
        refused = client.post(
            f"{base}/projects/{PROJECT}/activation",
            headers=headers,
            json={
                "project_id": PROJECT,
                "release_id": release["release_id"],
                "operation_id": "slice-activate",
                "configuration_revision": "local-v1",
                "expected_revision": 0,
                "runtime_version": "graph.v1",
            },
        )
        assert refused.status_code == 422, refused.text
        assert slice_.request("GET", f"/projects/{PROJECT}/activation")["release_id"] is None
