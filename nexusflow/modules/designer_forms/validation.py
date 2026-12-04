"""Composition entry point for offline publication authoring checks."""

import re
from typing import Literal

from nexusflow.contracts.validation import ValidationIssue
from nexusflow.modules.designer_forms.form_definition import validate_form_definition
from nexusflow.modules.designer_forms.graph import validate_graph
from nexusflow.modules.designer_forms.graph_v1 import graph_v1_workflows, validate_graph_v1
from nexusflow.modules.designer_forms.mappings import validate_mappings
from nexusflow.modules.designer_forms.types import DescriptorCatalog
from nexusflow.modules.project_versioning.types import ProjectContent
from nexusflow.modules.project_versioning.validation import BuiltinContentValidator

_NODE_CONFIGURATION = re.compile(
    r"^(/workflows/\d+/nodes/\d+)/(?:input_mapping|activity_ref|policy|kind)"
)

GraphV1Mode = Literal["off", "auto", "always"]


class AuthoringValidator:
    """Publication validator.

    `graph_v1` selects the strict `graph.v1` slice rules (ADR 0073): `off` keeps the
    foundation behavior, `auto` applies them to workflows that contain a decision, parallel or
    join node (those can only run on `graph.v1`), and `always` applies them to every workflow.
    """

    def __init__(self, catalog: DescriptorCatalog, *, graph_v1: GraphV1Mode = "off") -> None:
        self.catalog = catalog
        self.graph_v1 = graph_v1

    def validate(self, content: ProjectContent) -> tuple[ValidationIssue, ...]:
        baseline = BuiltinContentValidator().validate(content)
        # Malformed graph/resource references cannot safely enter deeper analyses.
        if baseline:
            return baseline
        form_issues = tuple(
            ValidationIssue(f"/forms/{index}{issue.path}", issue.code, issue.message)
            for index, form in enumerate(content.forms)
            for issue in validate_form_definition(form)
        )
        graph_issues = validate_graph(content)
        mapping_issues = validate_mappings(content, self.catalog)
        if self.graph_v1 == "off":
            return form_issues + graph_issues + mapping_issues
        selected = None if self.graph_v1 == "always" else graph_v1_workflows(content)
        strict = validate_graph_v1(content, selected)
        # One located error per defect: node-level graph.v1 errors replace the generic
        # activity-schema errors for the same node.
        flagged = {
            match.group(1)
            for issue in strict
            if (match := _NODE_CONFIGURATION.match(issue.path)) is not None
        }
        mapping_issues = tuple(
            issue
            for issue in mapping_issues
            if not any(issue.path == node or issue.path.startswith(node + "/") for node in flagged)
        )
        seen = {(issue.path, issue.code) for issue in graph_issues}
        extra = tuple(issue for issue in strict if (issue.path, issue.code) not in seen)
        return form_issues + graph_issues + extra + mapping_issues
