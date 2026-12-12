"""F10-T06 verification.md gate: recovery/capacity/unresolved/lint sections present."""

from __future__ import annotations

import re
from pathlib import Path

VERIFICATION = (
    Path(__file__).resolve().parents[2]
    / "modules"
    / "10-operations-portability"
    / "integration"
    / "verification.md"
)


def test_verification_md_records_required_sections() -> None:
    assert VERIFICATION.is_file()
    text = VERIFICATION.read_text(encoding="utf-8")
    for heading in (
        "## Recovery observations",
        "## Capacity observations",
        "## Unresolved production targets",
        "## Applicable commands and lint",
        "## Deployment modifications",
        "## Production gate",
    ):
        assert heading in text
    assert "pending" in text.lower()
    assert re.search(r"(?i)zero deployment|none", text)
    assert "Do **not** invent" in text or "do **not** invent" in text.lower()
    unresolved = [line for line in text.splitlines() if line.strip().startswith("- [ ]")]
    assert len(unresolved) >= 8
    assert "uv run ruff check" in text
    assert "uv run mypy" in text
    assert "F10-A01" in text and "F10-A05" in text
