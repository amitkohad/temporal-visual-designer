"""Built-in `nexus.http.json` descriptor in the Dev palette (ADR 0073, F08-T05s).

Fake-port checks only: no live HTTP and no production-provider claim.
"""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from nexusflow.contracts.graph import HTTP_JSON_ACTIVITY_REF
from nexusflow.contracts.models import ActivityDescriptor, ActivityRef, Scope
from nexusflow.modules.connectors.blob_descriptor import (
    blob_get_activity_ref,
    blob_put_activity_ref,
)
from nexusflow.modules.connectors.builtin_catalog import (
    BuiltinActivityCatalog,
    builtin_activity_descriptors,
)
from nexusflow.modules.connectors.json_map_descriptor import JSON_MAP_ACTIVITY_REF
from nexusflow.modules.connectors.sql_descriptor import SQL_QUERY_ACTIVITY_REF
from nexusflow.modules.connectors.sql_execute_descriptor import SQL_EXECUTE_ACTIVITY_REF
from nexusflow.modules.designer_forms.validation import AuthoringValidator
from nexusflow.modules.project_versioning.repository import SQLiteProjectRepository
from nexusflow.modules.project_versioning.service import ProjectService
from nexusflow.modules.project_versioning.types import (
    ProjectContent,
    ResolvedArtifact,
    VersioningError,
)
from nexusflow.tests.graph_contracts import loader

DEV = Scope(organization_id="acme", environment_id="dev")
STAGING = Scope(organization_id="acme", environment_id="staging")
CUSTOM = ActivityRef(activity_id="custom", version="1.0.0", artifact_digest="sha256:" + "b" * 64)


class Authorization:
    def authorize(self, scope: Scope, permission: str, project_id: str) -> str:
        return "business-author"


class Inner:
    def __init__(self) -> None:
        self.seen: list[ActivityRef] = []

    def descriptor(self, reference: ActivityRef) -> ActivityDescriptor | None:
        self.seen.append(reference)
        return None

    def resolve(self, reference: ActivityRef) -> ResolvedArtifact | None:
        self.seen.append(reference)
        return ResolvedArtifact(reference) if reference == CUSTOM else None


def test_descriptors_include_http_blob_sql_json_map_and_execute_builtins():
    descriptors = builtin_activity_descriptors()
    assert len(descriptors) == 6
    refs = [descriptor.activity_ref for descriptor in descriptors]
    assert refs == [
        HTTP_JSON_ACTIVITY_REF,
        blob_get_activity_ref(),
        blob_put_activity_ref(),
        SQL_QUERY_ACTIVITY_REF,
        SQL_EXECUTE_ACTIVITY_REF,
        JSON_MAP_ACTIVITY_REF,
    ]
    assert refs[0].activity_id == "nexus.http.json"
    assert refs[1].activity_id == "nexus.blob.get"
    assert refs[2].activity_id == "nexus.blob.put"
    assert refs[3].activity_id == "nexus.sql.query"
    assert refs[4].activity_id == "nexus.sql.execute"
    assert refs[5].activity_id == "nexus.json.map"


def test_palette_lists_all_builtins_for_dev_only():
    assert [d.activity_ref for d in BuiltinActivityCatalog(DEV).palette()] == [
        HTTP_JSON_ACTIVITY_REF,
        blob_get_activity_ref(),
        blob_put_activity_ref(),
        SQL_QUERY_ACTIVITY_REF,
        SQL_EXECUTE_ACTIVITY_REF,
        JSON_MAP_ACTIVITY_REF,
    ]
    assert BuiltinActivityCatalog(DEV).palette("http")
    assert {d.activity_ref.activity_id for d in BuiltinActivityCatalog(DEV).palette("blob")} == {
        "nexus.blob.get",
        "nexus.blob.put",
    }
    assert BuiltinActivityCatalog(DEV).palette("sql")
    assert {d.activity_ref.activity_id for d in BuiltinActivityCatalog(DEV).palette("execute")} == {
        "nexus.sql.execute",
    }
    assert BuiltinActivityCatalog(DEV).palette("json map")
    assert BuiltinActivityCatalog(DEV).palette("no-such-activity") == ()
    assert BuiltinActivityCatalog(STAGING).palette() == ()


def test_descriptor_identity_is_stable_across_a_fresh_interpreter():
    script = (
        "import json;"
        "from nexusflow.modules.connectors.builtin_catalog import builtin_activity_descriptors as d;"
        "print(json.dumps([x.model_dump(mode='json') for x in d()], sort_keys=True))"
    )
    root = Path(__file__).parents[3]
    run = subprocess.run(
        [sys.executable, "-c", script], check=True, capture_output=True, text=True, cwd=root
    )
    here = json.dumps(
        [d.model_dump(mode="json") for d in builtin_activity_descriptors()], sort_keys=True
    )
    assert run.stdout.strip() == here


def test_builtin_resolves_without_a_python_artifact():
    catalog = BuiltinActivityCatalog(DEV)
    assert catalog.resolve(HTTP_JSON_ACTIVITY_REF) == ResolvedArtifact(HTTP_JSON_ACTIVITY_REF)
    assert catalog.descriptor(HTTP_JSON_ACTIVITY_REF) is not None
    assert catalog.resolve(blob_get_activity_ref()) == ResolvedArtifact(blob_get_activity_ref())
    assert catalog.resolve(blob_put_activity_ref()) == ResolvedArtifact(blob_put_activity_ref())
    assert catalog.descriptor(blob_get_activity_ref()) is not None
    assert catalog.descriptor(blob_put_activity_ref()) is not None
    assert catalog.resolve(SQL_QUERY_ACTIVITY_REF) == ResolvedArtifact(SQL_QUERY_ACTIVITY_REF)
    assert catalog.descriptor(SQL_QUERY_ACTIVITY_REF) is not None
    assert catalog.resolve(JSON_MAP_ACTIVITY_REF) == ResolvedArtifact(JSON_MAP_ACTIVITY_REF)
    assert catalog.descriptor(JSON_MAP_ACTIVITY_REF) is not None
    assert catalog.resolve(SQL_EXECUTE_ACTIVITY_REF) == ResolvedArtifact(SQL_EXECUTE_ACTIVITY_REF)
    assert catalog.descriptor(SQL_EXECUTE_ACTIVITY_REF) is not None


def test_non_matching_digest_and_other_scopes_fall_through_to_the_inner_catalog():
    inner = Inner()
    catalog = BuiltinActivityCatalog(DEV, inner)
    wrong = HTTP_JSON_ACTIVITY_REF.model_copy(update={"artifact_digest": "sha256:" + "c" * 64})
    assert catalog.descriptor(wrong) is None
    assert catalog.resolve(wrong) is None
    assert catalog.resolve(CUSTOM) == ResolvedArtifact(CUSTOM)
    staging = BuiltinActivityCatalog(STAGING, inner)
    assert staging.descriptor(HTTP_JSON_ACTIVITY_REF) is None
    assert staging.resolve(HTTP_JSON_ACTIVITY_REF) is None
    assert BuiltinActivityCatalog(STAGING).resolve(HTTP_JSON_ACTIVITY_REF) is None
    assert wrong in inner.seen and HTTP_JSON_ACTIVITY_REF in inner.seen


def service(tmp_path: Path, scope: Scope) -> ProjectService:
    catalog = BuiltinActivityCatalog(scope)
    return ProjectService(
        SQLiteProjectRepository(tmp_path / "builtin.db"),
        Authorization(),
        AuthoringValidator(catalog, graph_v1="auto"),
        catalog,
    )


@pytest.mark.parametrize("name", ["project.json", "valid/approval-outcome-route.json"])
def test_slice_project_publishes_in_dev_with_only_the_builtin(tmp_path, name):
    projects = service(tmp_path, DEV)
    revision = projects.create(DEV, "slice", "Slice", loader.content_text(name))
    release = projects.publish(DEV, "slice", revision.number, "release-1")
    assert json.loads(release.artifacts_json) == [HTTP_JSON_ACTIVITY_REF.model_dump(mode="json")]


def test_validator_rejects_the_builtin_pin_where_it_is_not_offered():
    content = ProjectContent.model_validate_json(loader.content_text("project.json"))
    validator = AuthoringValidator(BuiltinActivityCatalog(STAGING), graph_v1="auto")
    assert any(issue.path.endswith("/activity_ref") for issue in validator.validate(content))


@pytest.mark.parametrize("name", loader.invalid_names())
def test_invalid_slice_variants_stay_unpublishable(tmp_path, name):
    projects = service(tmp_path, DEV)
    revision = projects.create(DEV, "slice", "Slice", loader.content_text(f"invalid/{name}.json"))
    expected = {issue["code"] for issue in loader.load("invalid/expected.json")[name]["issues"]}
    with pytest.raises(VersioningError) as caught:
        projects.publish(DEV, "slice", revision.number, "release-1")
    assert caught.value.code == "validation_failed"
    assert expected <= {issue.code for issue in caught.value.issues}
