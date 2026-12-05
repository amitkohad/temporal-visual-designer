"""proof.v1 child-workflow compile helpers (same-project release binding).

graph.v1 still rejects ``child_workflow`` (ADR 0073). This module expands a parent
proof plan by compiling sibling workflow definitions into nested ``ExecutionPlan``
payloads carried on ``Step.child_plan_json``.
"""

from __future__ import annotations

import json
from collections.abc import Mapping

from pydantic import JsonValue

from nexusflow.contracts import Scope
from nexusflow.modules.durable_runtime.preflight import PlanError, compile_plan
from nexusflow.modules.durable_runtime.types import (
    ExecutionPlan,
    ReleaseBinding,
    Step,
    encode_child_plan,
)

MAX_CHILD_DEPTH = 8
_COMPLETION = frozenset({"await", "abandon"})


def child_refs(definition_json: str) -> tuple[str, ...]:
    """Return ordered unique child workflow_id references from a workflow JSON."""
    try:
        payload = json.loads(definition_json)
    except (TypeError, ValueError, UnicodeError):
        raise PlanError("Invalid workflow definition") from None
    if not isinstance(payload, dict) or not isinstance(payload.get("nodes"), list):
        raise PlanError("Invalid workflow definition")
    seen: set[str] = set()
    ordered: list[str] = []
    for node in payload["nodes"]:
        if not isinstance(node, dict) or node.get("kind") != "child_workflow":
            continue
        mapping = node.get("input_mapping")
        if not isinstance(mapping, dict):
            continue
        target = mapping.get("workflow_id")
        if isinstance(target, str) and target not in seen:
            seen.add(target)
            ordered.append(target)
    return tuple(ordered)


def _completion(mapping: dict[str, JsonValue]) -> str:
    value = mapping.get("completion", "await")
    if value not in _COMPLETION:
        raise PlanError("Child workflow completion must be await or abandon")
    return str(value)


def _child_input(mapping: dict[str, JsonValue]) -> dict[str, JsonValue]:
    if "input" not in mapping:
        return {}
    value = mapping["input"]
    if not isinstance(value, dict):
        raise PlanError("Child workflow input must be an object")
    return value


def compile_plan_with_children(
    definition_json: str,
    binding: ReleaseBinding,
    authorized_scope: Scope,
    *,
    inputs: dict[str, JsonValue] | None = None,
    siblings: Mapping[str, str] | None = None,
    debug: bool = False,
    breakpoints: tuple[str, ...] = (),
    _stack: tuple[str, ...] = (),
    _depth: int = 0,
) -> ExecutionPlan:
    """Compile a proof plan, embedding nested child plans from ``siblings``.

    ``siblings`` maps workflow_id → workflow definition JSON for every reachable
    child in the same activated project release. Missing targets fail closed.
    """
    plan = compile_plan(
        definition_json,
        binding,
        authorized_scope,
        inputs=inputs,
        debug=debug,
        breakpoints=breakpoints,
    )
    if plan.workflow_id in _stack:
        raise PlanError("Child workflow references must not be recursive")
    stack = (*_stack, plan.workflow_id)
    if _depth > MAX_CHILD_DEPTH:
        raise PlanError("Child workflow nesting exceeds the proof depth limit")
    catalog = dict(siblings or {})
    expanded: list[Step] = []
    for step in plan.steps:
        if step.kind != "child_workflow":
            expanded.append(step)
            continue
        if _depth >= MAX_CHILD_DEPTH:
            raise PlanError("Child workflow nesting exceeds the proof depth limit")
        try:
            mapping = json.loads(step.input_json)
        except (TypeError, ValueError, UnicodeError):
            raise PlanError("Invalid child workflow mapping") from None
        if not isinstance(mapping, dict):
            raise PlanError("Invalid child workflow mapping")
        target = mapping.get("workflow_id")
        if not isinstance(target, str) or not target:
            raise PlanError("Child workflow requires workflow_id")
        _completion(mapping)
        child_inputs = _child_input(mapping)
        child_json = catalog.get(target)
        if child_json is None:
            raise PlanError("Child workflow is not in the active release")
        if target in stack:
            raise PlanError("Child workflow references must not be recursive")
        child_plan = compile_plan_with_children(
            child_json,
            binding,
            authorized_scope,
            inputs=child_inputs,
            siblings=catalog,
            debug=False,
            breakpoints=(),
            _stack=stack,
            _depth=_depth + 1,
        )
        if child_plan.workflow_id != target:
            raise PlanError("Resolved child workflow does not match reference")
        expanded.append(
            Step(
                node_id=step.node_id,
                kind=step.kind,
                input_json=step.input_json,
                activity_id=step.activity_id,
                activity_version=step.activity_version,
                artifact_digest=step.artifact_digest,
                timeout_seconds=step.timeout_seconds,
                maximum_attempts=step.maximum_attempts,
                delay_seconds=step.delay_seconds,
                task_approval_json=step.task_approval_json,
                child_plan_json=encode_child_plan(child_plan),
            )
        )
    return ExecutionPlan(
        binding=plan.binding,
        workflow_id=plan.workflow_id,
        definition_digest=plan.definition_digest,
        steps=tuple(expanded),
        input_json=plan.input_json,
        debug=plan.debug,
        breakpoints=plan.breakpoints,
    )
