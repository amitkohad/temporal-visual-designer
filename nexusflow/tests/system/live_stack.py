"""Real local launcher for the browser acceptance run (NF-T016d).

Initializes a fresh local-demo state directory with every slice profile, starts
`nexusflow-local serve --ui` against a real Temporal dev server, installs the persistent mock
fixtures through the signed API, prints one JSON line describing the stack and then runs until its
stdin closes or it receives a termination signal. Local-demo token and mock connector only.
"""

import argparse
import json
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

import httpx

from nexusflow.tests.runtime.test_local_launcher_integration import (
    ROOT,
    _command,
    _options,
    _ports,
    _run,
    _wait_health,
)
from nexusflow.tests.system.helpers import grant_administrator, grant_author
from nexusflow.tests.system.slice_support import PROFILE_COMMANDS, Slice, initialize_state

EXTRA_CONNECTION = "notify-api"
EXTRA_FIXTURE = {
    "method": "GET",
    "path": "/notifications/pending",
    "status_code": 200,
    "response_json_body": {"pending": 0},
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--state-dir", type=Path)
    parser.add_argument("--ui-dir", type=Path, default=ROOT / "web" / "dist")
    parser.add_argument("--api-port", type=int)
    parser.add_argument("--temporal-port", type=int)
    options = parser.parse_args(argv)
    executable = shutil.which("temporal")
    if executable is None:
        print("Install the Temporal CLI", file=sys.stderr)
        return 2
    state = options.state_dir or Path(tempfile.mkdtemp(prefix="nexusflow-live-")) / "state"
    organization, headers = initialize_state(state, PROFILE_COMMANDS)
    # F09 Promote browser slice: UAT package.import/activate + connection.manage.
    grant_author(state, organization, "uat", "uat-author")
    grant_administrator(state, organization, "uat", "uat-admin")
    api_port, temporal_port = options.api_port, options.temporal_port
    if api_port is None or temporal_port is None:
        api_port, temporal_port = _ports()
    log = state.parent / "launcher.log"
    stop = threading.Event()
    for name in ("SIGTERM", "SIGINT"):
        signal.signal(getattr(signal, name), lambda *_: stop.set())
    threading.Thread(target=lambda: (sys.stdin.read(), stop.set()), daemon=True).start()
    with log.open("ab") as output:
        process = subprocess.Popen(
            _command(
                state,
                "serve",
                "--ui",
                "--ui-dir",
                str(options.ui_dir),
                "--api-port",
                str(api_port),
                "--temporal-port",
                str(temporal_port),
                "--temporal-cli",
                executable,
            ),
            cwd=ROOT,
            stdin=subprocess.PIPE,
            stdout=output,
            stderr=subprocess.STDOUT,
            **_options(),
        )
        try:
            url = f"http://127.0.0.1:{api_port}"
            with httpx.Client(base_url=url, timeout=5) as client:
                _wait_health(client, process)
                base = f"/api/v1/organizations/{organization}/environments/dev"
                prepared = Slice(client, base, headers)
                digests = prepared.install_fixtures()
                digests[EXTRA_CONNECTION] = prepared.request(
                    "PUT",
                    f"/connections/{EXTRA_CONNECTION}/revisions/v1/mock-fixture",
                    expect={200, 201},
                    json=EXTRA_FIXTURE,
                )["fixture_digest"]
            token = headers["Authorization"].removeprefix("Bearer ")
            print(
                json.dumps(
                    {
                        "url": url,
                        "organization_id": organization,
                        "environment_id": "dev",
                        "token": token,
                        "state_directory": str(state),
                        "log": str(log),
                        "fixture_digests": digests,
                        "uat_grants": [
                            "business_author",
                            "organization_administrator",
                        ],
                    }
                ),
                flush=True,
            )
            stop.wait()
        finally:
            if process.poll() is None:
                _run(state, "stop")
                try:
                    process.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=10)
    return 0


if __name__ == "__main__":
    sys.exit(main())
