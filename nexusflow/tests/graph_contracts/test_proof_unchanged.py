"""`proof.v1` bytes are frozen: graph.v1 is added beside it, never through it."""

import hashlib
import json
from dataclasses import asdict, fields

from nexusflow.contracts.graph import (
    GRAPH_RUNTIME_VERSION,
    PROOF_RUNTIME_VERSION,
    RUNTIME_VERSIONS,
    WORKFLOW_TYPES,
    workflow_definition_digest,
)
from nexusflow.contracts.models import Scope, WorkflowDefinition
from nexusflow.modules.durable_runtime.preflight import compile_plan
from nexusflow.modules.durable_runtime.types import ExecutionPlan, ReleaseBinding, Step
from nexusflow.modules.durable_runtime.workflow import ProofWorkflow

from . import loader

PROOF_DEFINITION_DIGEST = "sha256:535000c26249bec98038bf488d5ed4453d74f805bd38152b6b96fa07d4c4c70f"
PROOF_START_FINGERPRINT = "f1b7a02504bab8a8074c8f958a7cb6b63ee4c52eff7a745ed00cfe5abe066ee0"
BINDING = ReleaseBinding("local-demo", "dev", "rel-1", "sha256:" + "a" * 64, "cfg-1")


def proof_plan():
    project = json.loads((loader.EXAMPLES / "local-approval-form-project.json").read_text())
    workflow = project["content"]["workflows"][0]
    plan = compile_plan(
        json.dumps(workflow), BINDING, Scope(organization_id="local-demo", environment_id="dev")
    )
    return workflow, plan


def start_fingerprint(plan: ExecutionPlan) -> str:
    """The `TemporalStartDispatcher` journal rule for an unmanaged proof.v1 plan."""
    serialized = asdict(plan)
    binding = serialized.get("binding")
    if isinstance(binding, dict) and binding.get("binding_revision_id") is None:
        binding.pop("binding_revision_id", None)
    for step in serialized["steps"]:
        if step.get("task_approval_json") == "":
            step.pop("task_approval_json")
        if step.get("child_plan_json") == "":
            step.pop("child_plan_json")
    canonical = json.dumps(serialized, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def test_proof_plan_digest_and_fingerprint_are_pinned():
    workflow, plan = proof_plan()
    assert plan.definition_digest == PROOF_DEFINITION_DIGEST
    assert start_fingerprint(plan) == PROOF_START_FINGERPRINT
    assert workflow_definition_digest(
        WorkflowDefinition.model_validate_json(json.dumps(workflow))
    ) == (PROOF_DEFINITION_DIGEST)
    assert plan.binding.runtime_version == PROOF_RUNTIME_VERSION


def test_proof_dataclass_fields_are_unchanged():
    assert [field.name for field in fields(ReleaseBinding)] == [
        "organization_id",
        "environment_id",
        "release_id",
        "release_digest",
        "configuration_revision",
        "runtime_version",
        "binding_revision_id",
    ]
    assert [field.name for field in fields(ExecutionPlan)] == [
        "binding",
        "workflow_id",
        "definition_digest",
        "steps",
        "input_json",
        "debug",
        "breakpoints",
    ]
    assert [field.name for field in fields(Step)][:2] == ["node_id", "kind"]


def test_runtime_versions_and_workflow_types():
    assert RUNTIME_VERSIONS == (PROOF_RUNTIME_VERSION, GRAPH_RUNTIME_VERSION)
    assert WORKFLOW_TYPES["proof.v1"] == "NexusFlowProofV1"
    assert WORKFLOW_TYPES["graph.v1"] == "NexusFlowGraphV1"
    assert ProofWorkflow.__temporal_workflow_definition.name == "NexusFlowProofV1"  # type: ignore[attr-defined]
    assert len(set(WORKFLOW_TYPES.values())) == 2


def test_proof_compile_plan_still_rejects_graph_kinds():
    """`compile_plan` must keep failing closed on decision/parallel until routing exists."""
    import pytest

    from nexusflow.modules.durable_runtime.preflight import PlanError

    workflow = loader.read_text("workflow.json")
    with pytest.raises(PlanError):
        compile_plan(
            workflow,
            ReleaseBinding("local-demo", "dev", "rel-1", "sha256:" + "a" * 64, "cfg-1"),
            Scope(organization_id="local-demo", environment_id="dev"),
            inputs={"amount": 1},
        )
