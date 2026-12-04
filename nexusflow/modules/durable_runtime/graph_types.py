"""Small deterministic result types for the `graph.v1` workflow (safe inside the sandbox)."""

from dataclasses import dataclass

from nexusflow.modules.durable_runtime.types import ReleaseBinding


@dataclass(frozen=True)
class GraphExecutionResult:
    """Terminal result. Outputs are private status-only HTTP results keyed by node ID."""

    binding: ReleaseBinding
    definition_digest: str
    completed_nodes: tuple[str, ...]
    activity_outputs: dict[str, str]
    decisions: dict[str, str]
    progress_json: str
