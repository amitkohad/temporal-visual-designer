"""Authoring validation of the `graph.v1` MVP slice (ADR 0073, F03-T002c)."""

import copy
import json
from typing import Any

import pytest

from nexusflow.modules.designer_forms.graph_v1 import graph_v1_workflows, validate_graph_v1
from nexusflow.modules.project_versioning.types import ProjectContent
from nexusflow.tests.graph_contracts import loader


def content(name: str) -> ProjectContent:
    return ProjectContent.model_validate_json(loader.content_text(name))


def mutated(change: Any) -> ProjectContent:
    raw = copy.deepcopy(loader.load("project.json")["content"])
    change(raw["workflows"][0])
    return ProjectContent.model_validate_json(json.dumps(raw))


def found(project: ProjectContent) -> list[tuple[str, str]]:
    return sorted((issue.path, issue.code) for issue in validate_graph_v1(project))


def node(workflow: dict[str, Any], node_id: str) -> dict[str, Any]:
    return next(item for item in workflow["nodes"] if item["node_id"] == node_id)


def kinds(workflow: dict[str, Any]) -> dict[str, str]:
    return {item["node_id"]: item["kind"] for item in workflow["nodes"]}


@pytest.mark.parametrize("name", loader.invalid_names())
def test_invalid_fixture_matches_expected_issues_exactly(name):
    expected = loader.load("invalid/expected.json")[name]["issues"]
    actual = [
        {"path": issue.path, "code": issue.code}
        for issue in validate_graph_v1(content(f"invalid/{name}.json"))
    ]
    assert sorted(actual, key=lambda item: item["path"]) == sorted(
        expected, key=lambda item: item["path"]
    )


@pytest.mark.parametrize("name", ["project.json", "valid/approval-outcome-route.json"])
def test_valid_fixtures_have_no_issues(name):
    assert validate_graph_v1(content(name)) == ()


def test_graph_workflows_are_selected_by_graph_only_kinds():
    project = content("project.json")
    assert graph_v1_workflows(project) == {workflow.workflow_id for workflow in project.workflows}
    assert graph_v1_workflows(mutated(lambda workflow: None)) != frozenset()


def test_workflow_selection_ignores_proof_workflows():
    def change(workflow):
        workflow["nodes"] = [item for item in workflow["nodes"] if item["kind"] in {"start", "end"}]
        workflow["edges"] = []

    assert graph_v1_workflows(mutated(change)) == frozenset()


def test_decision_branch_inside_parallel_is_rejected():
    def change(workflow):
        nodes = kinds(workflow)
        decision = next(key for key, kind in nodes.items() if kind == "decision")
        branch = next(
            edge
            for edge in workflow["edges"]
            if nodes[edge["source_node_id"]] == "parallel" and edge["source_port"] == "branch_1"
        )
        branch["target_node_id"] = decision

    assert any(code == "invalid_parallel" for _, code in found(mutated(change)))


def test_nested_parallel_is_rejected():
    def change(workflow):
        nodes = kinds(workflow)
        fork = next(key for key, kind in nodes.items() if kind == "parallel")
        inner = copy.deepcopy(node(workflow, fork))
        inner["node_id"] = "inner_fork"
        workflow["nodes"].append(inner)
        edge = next(
            item
            for item in workflow["edges"]
            if item["source_node_id"] == fork and item["source_port"] == "branch_1"
        )
        edge["target_node_id"] = "inner_fork"
        edge["target_port"] = "in"

    issues = found(mutated(change))
    assert ("/workflows/0/nodes/9", "nested_parallel") in issues


def test_join_input_bound_to_the_wrong_branch_is_unmatched():
    def change(workflow):
        joins = [edge for edge in workflow["edges"] if edge["target_port"] == "branch_1"]
        assert joins
        for edge in joins:
            edge["target_port"] = "branch_2"

    assert any(code == "unmatched_join" for _, code in found(mutated(change)))


def test_extra_start_node_is_invalid_start():
    def change(workflow):
        start = next(key for key, kind in kinds(workflow).items() if kind == "start")
        extra = copy.deepcopy(node(workflow, start))
        extra["node_id"] = "second_start"
        workflow["nodes"].append(extra)

    assert any(code == "invalid_start" for _, code in found(mutated(change)))


def test_decision_operand_must_target_a_dominating_activity():
    def change(workflow):
        decision = next(item for item in workflow["nodes"] if item["kind"] == "decision")
        rule = decision["input_mapping"]["rules"][0]["when"]
        assert rule["left"]["kind"] == "status_code"
        rule["left"]["node_id"] = next(
            item["node_id"] for item in workflow["nodes"] if item["kind"] == "end"
        )

    assert any(code == "invalid_decision_operand" for _, code in found(mutated(change)))


def test_limits_are_enforced():
    def change(workflow):
        tail = next(item for item in workflow["nodes"] if item["kind"] == "end")
        for index in range(60):
            clone = copy.deepcopy(tail)
            clone["node_id"] = f"extra_end_{index}"
            workflow["nodes"].append(clone)

    assert any(code == "definition_limit" for _, code in found(mutated(change)))


def approval_outcome_project(change: Any) -> ProjectContent:
    raw = copy.deepcopy(loader.load("valid/approval-outcome-route.json")["content"])
    change(raw["workflows"][0])
    return ProjectContent.model_validate_json(json.dumps(raw))


def test_approval_outcome_requires_continue_on_reject():
    def change(workflow):
        node(workflow, "approve")["input_mapping"]["on_reject"] = "fail"

    assert found(approval_outcome_project(change)) == [
        ("/workflows/0/nodes/8/input_mapping/rules/0/when/left/node_id", "invalid_decision_operand")
    ]


def test_approval_outcome_accepts_only_equality_with_decision_literals():
    def change(workflow):
        rule = node(workflow, "verdict")["input_mapping"]["rules"][0]["when"]
        rule["right"] = "maybe"

    codes = {code for _, code in found(approval_outcome_project(change))}
    assert codes <= {"invalid_decision_rule", "invalid_decision_operand"}
    assert codes


def test_input_pointer_literal_must_match_declared_schema_type():
    def change(workflow):
        decision = node(workflow, "route")
        for rule in decision["input_mapping"]["rules"]:
            if rule["when"]["left"]["kind"] == "input":
                rule["when"]["right"] = True

    assert any(
        code == "invalid_decision_rule" for _, code in found(approval_outcome_project(change))
    )


def test_http_policy_other_than_the_pinned_default_is_rejected():
    def change(workflow):
        node(workflow, "fetch")["policy"] = {"timeout_seconds": 5, "maximum_attempts": 3}

    assert found(approval_outcome_project(change))


def test_human_task_accepts_only_managed_keys():
    def change(workflow):
        node(workflow, "approve")["input_mapping"]["human_task"]["title"] = "free text"

    assert ("/workflows/0/nodes/4/input_mapping/human_task", "unmanaged_approval") in found(
        approval_outcome_project(change)
    )
