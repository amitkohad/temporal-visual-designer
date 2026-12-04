"""The golden `mvp-slice` fixtures are valid, fresh and consistent with the contracts."""

import json
import subprocess
import sys

import pytest

from nexusflow.contracts.graph import GRAPH_ISSUE_CODES
from nexusflow.contracts.validation import validate_contract
from nexusflow.modules.designer_forms.graph import validate_graph
from nexusflow.modules.project_versioning.types import ProjectContent

from . import loader
from .conformance import graph_issues


def issues(project_name: str) -> list[dict[str, str]]:
    return [
        {"path": issue.path, "code": issue.code}
        for issue in validate_graph(
            ProjectContent.model_validate_json(loader.content_text(project_name))
        )
    ]


def test_fixtures_are_fresh(tmp_path):
    script = loader.FIXTURES / "build_fixtures.py"
    before = {path: path.read_bytes() for path in loader.FIXTURES.rglob("*.json")}
    subprocess.run([sys.executable, str(script)], check=True)
    after = {path: path.read_bytes() for path in loader.FIXTURES.rglob("*.json")}
    assert before == after


@pytest.mark.parametrize("name", ["project.json", "valid/approval-outcome-route.json"])
def test_valid_projects_pass_foundation_and_graph_rules(name):
    content = loader.load(name)["content"]
    assert issues(name) == []
    assert graph_issues(content) == []
    for workflow in content["workflows"]:
        assert validate_contract("workflow", json.dumps(workflow)).issues == ()


def test_valid_project_nodes_cover_every_slice_kind():
    kinds = {node["kind"] for node in loader.load("workflow.json")["nodes"]}
    assert kinds == {"start", "activity", "decision", "parallel", "approval", "join", "end"}
    assert loader.load("project.json")["content"]["workflows"] == [loader.load("workflow.json")]


@pytest.mark.parametrize("name", loader.invalid_names())
def test_invalid_variants_are_foundation_parseable_and_located(name):
    expected = loader.load("invalid/expected.json")[name]
    ProjectContent.model_validate_json(loader.content_text(f"invalid/{name}.json"))
    assert expected["description"]
    assert {issue["code"] for issue in expected["issues"]} <= set(GRAPH_ISSUE_CODES)
    found = graph_issues(loader.load(f"invalid/{name}.json")["content"])
    if name == "unpaired-join":
        found = issues(f"invalid/{name}.json")
    assert found == expected["issues"]


def test_every_issue_code_used_by_a_variant_is_in_the_closed_vocabulary():
    used = {
        issue["code"]
        for entry in loader.load("invalid/expected.json").values()
        for issue in entry["issues"]
    }
    assert used == {
        "unmatched_join",
        "missing_default_branch",
        "unsupported_kind",
        "unsupported_error_routes",
        "unsupported_activity",
        "unsupported_execution_mode",
        "invalid_http_input",
        "invalid_decision_operand",
        "invalid_decision_rule",
        "unmanaged_approval",
    }


def test_fixtures_contain_no_secrets_or_personal_data():
    text = "".join(path.read_text() for path in loader.FIXTURES.rglob("*.json")).lower()
    for marker in ("password", "secret", "bearer", "authorization", "@"):
        assert marker not in text
