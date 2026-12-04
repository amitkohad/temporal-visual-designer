"""Typed access to the golden `mvp-slice` fixtures shared by the Python and web lanes."""

import json
from pathlib import Path
from typing import Any

FIXTURES = Path(__file__).parents[1] / "fixtures" / "mvp_slice"
EXAMPLES = Path(__file__).parents[3] / "examples"


def read_text(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def load(name: str) -> Any:
    return json.loads(read_text(name))


def invalid_names() -> list[str]:
    return sorted(load("invalid/expected.json"))


def content_text(project_name: str) -> str:
    """Project content as strict-JSON text (strict models require `model_validate_json`)."""
    return json.dumps(load(project_name)["content"])
