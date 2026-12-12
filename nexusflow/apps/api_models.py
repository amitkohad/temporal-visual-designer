"""Versioned browser-facing payloads; scope and placement never come from bodies."""

import json
from typing import Annotated, Literal

from pydantic import (
    Field,
    JsonValue,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from nexusflow.contracts.models import ActivityRef, Contract, Digest, Identifier
from nexusflow.modules.activity_catalog.types import ActivityManifest
from nexusflow.modules.designer_forms.templates import TemplateAssignment
from nexusflow.modules.package_promotion.types import DeploymentEvidence


class JsonRequest(Contract):
    @model_validator(mode="after")
    def finite_json(self) -> "JsonRequest":
        try:
            json.dumps(self.model_dump(mode="json"), allow_nan=False)
        except (ValueError, RecursionError):
            raise ValueError("Request must contain finite JSON values") from None
        return self


class CreateProject(JsonRequest):
    project_id: Identifier
    name: Annotated[str, Field(min_length=1, max_length=200)]
    content: dict[str, JsonValue]


class TemplateAssignmentRequest(Contract):
    rule: Literal["any_one", "all_approvers"] = "any_one"
    user_ids: Annotated[list[Identifier], Field(max_length=1000)] = Field(default_factory=list)
    group_ids: Annotated[list[Identifier], Field(max_length=1000)] = Field(default_factory=list)

    @model_validator(mode="after")
    def valid_assignment(self) -> "TemplateAssignmentRequest":
        self.to_assignment()
        return self

    def to_assignment(self) -> TemplateAssignment:
        return TemplateAssignment(
            rule=self.rule, user_ids=tuple(self.user_ids), group_ids=tuple(self.group_ids)
        )


class CreateTemplateProject(Contract):
    project_id: Identifier
    name: Annotated[str, Field(min_length=1, max_length=200)]
    assignments: Annotated[dict[str, TemplateAssignmentRequest], Field(max_length=20)]


class ReassignTask(JsonRequest):
    command_id: Identifier
    expected_revision: Annotated[int, Field(ge=1)]
    user_ids: Annotated[list[Identifier], Field(max_length=1000)] = Field(default_factory=list)
    group_ids: Annotated[list[Identifier], Field(max_length=1000)] = Field(default_factory=list)

    @model_validator(mode="after")
    def nonempty_assignment(self) -> "ReassignTask":
        if not self.user_ids and not self.group_ids:
            raise ValueError("At least one assignment is required")
        return self


class SaveProject(JsonRequest):
    expected_revision: Annotated[int, Field(ge=1, le=2**63 - 1)]
    summary: Annotated[str, Field(min_length=1, max_length=1000)]
    content: dict[str, JsonValue]


class ValidateProject(JsonRequest):
    content: dict[str, JsonValue]


class PublishProject(Contract):
    source_revision: Annotated[int, Field(ge=1, le=2**63 - 1)]
    idempotency_key: Identifier


class StartWorkflow(JsonRequest):
    workflow_id: Identifier
    idempotency_key: Identifier
    input: dict[str, JsonValue] = Field(default_factory=dict)
    source: Literal["manual", "api"] = "manual"


class CreateSchedule(JsonRequest):
    schedule_id: Identifier
    workflow_id: Identifier
    cron: Annotated[str, Field(min_length=5, max_length=128)]
    timezone: Annotated[str, Field(min_length=1, max_length=64)]
    overlap_policy: Literal["allow", "skip"] = "allow"
    input: dict[str, JsonValue] = Field(default_factory=dict)


class ScheduleView(Contract):
    schedule_id: Identifier
    project_id: Identifier
    workflow_id: Identifier
    cron: str
    timezone: str
    overlap_policy: Literal["allow", "skip"]
    enabled: bool
    created_at: str
    disabled_at: str | None = None


class CreateWebhook(JsonRequest):
    webhook_id: Identifier
    workflow_id: Identifier
    secret: Annotated[str, Field(min_length=1, max_length=256)]
    replay_window_seconds: Annotated[int, Field(ge=1, le=3600)] = 300


class WebhookView(Contract):
    webhook_id: Identifier
    project_id: Identifier
    workflow_id: Identifier
    replay_window_seconds: int
    enabled: bool
    created_at: str
    disabled_at: str | None = None


class DeliverWebhook(JsonRequest):
    input: dict[str, JsonValue] = Field(default_factory=dict)


class CreateFormStart(JsonRequest):
    form_start_id: Identifier
    workflow_id: Identifier
    form_definition: dict[str, JsonValue]


class FormStartView(Contract):
    form_start_id: Identifier
    project_id: Identifier
    workflow_id: Identifier
    enabled: bool
    created_at: str
    disabled_at: str | None = None


class SubmitFormStart(JsonRequest):
    idempotency_key: Identifier
    values: dict[str, JsonValue] = Field(default_factory=dict)


class ProjectRevision(Contract):
    project_id: Identifier
    revision: int
    parent_revision: int | None
    summary: str
    author_id: str
    created_at: str
    content: dict[str, JsonValue]


class ProjectRelease(Contract):
    project_id: Identifier
    release_id: Identifier
    source_revision: int
    checksum: Digest


class ProjectActivation(Contract):
    revision: int
    release_id: Identifier | None
    project_id: Identifier | None = None
    operation_id: Identifier | None = None
    previous_release_id: Identifier | None = None
    runtime_version: Identifier | None = None
    configuration_revision: Identifier | None = None
    checksum: Digest | None = None
    actor_id: str | None = None
    created_at: str | None = None
    evidence: DeploymentEvidence | None = None
    binding_revision_id: Identifier | None = None

    @model_serializer(mode="wrap")
    def serialize(self, handler: SerializerFunctionWrapHandler):  # type: ignore[no-untyped-def]
        # A return schema override would hide the model's typed OpenAPI properties.
        result: dict[str, object] = handler(self)
        if self.evidence is None:
            result.pop("evidence", None)
        if self.binding_revision_id is None:
            result.pop("binding_revision_id", None)
        return result


class ExecutionAccepted(Contract):
    execution_id: Identifier
    release_id: Identifier
    configuration_revision: Identifier
    state: Literal["accepted"] = "accepted"
    binding_revision_id: Identifier | None = None

    @model_serializer(mode="wrap")
    def serialize(self, handler: SerializerFunctionWrapHandler):  # type: ignore[no-untyped-def]
        result: dict[str, object] = handler(self)
        if self.binding_revision_id is None:
            result.pop("binding_revision_id", None)
        return result


class SubmitTaskForm(JsonRequest):
    expected_revision: Annotated[int, Field(ge=1)]
    values: dict[str, JsonValue]


class TaskFormSubmission(Contract):
    revision: Annotated[int, Field(ge=1)]


class RestoreProject(Contract):
    source_revision: Annotated[int, Field(ge=1, le=2**63 - 1)]
    expected_revision: Annotated[int, Field(ge=1, le=2**63 - 1)]
    summary: Annotated[str, Field(min_length=1, max_length=1000)]


class ProjectRevisionMetadata(Contract):
    revision: int
    parent_revision: int | None
    summary: str
    author_id: str
    created_at: str


class ProjectHistory(Contract):
    project_id: Identifier
    revisions: tuple[ProjectRevisionMetadata, ...]
    next_before_revision: int | None


class ProjectChange(Contract):
    path: str
    before_json: str | None
    after_json: str | None


class ProjectComparison(Contract):
    project_id: Identifier
    before_revision: int
    after_revision: int
    include_layout: bool
    changes: tuple[ProjectChange, ...]


class ActivityImport(Contract):
    digest: Digest
    manifest: ActivityManifest
    state: Literal["validated"]
    author_id: str
    created_at: str


class PublishActivity(Contract):
    artifact_digest: Digest


class TransitionActivity(Contract):
    reference: ActivityRef
    target: Literal["deprecated", "withdrawn"]
    expected_generation: Annotated[int, Field(ge=1, le=2**63 - 1)]
