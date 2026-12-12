"""NF-T017d: measured-results.md must list disposable recovery + a11y inventory."""

from __future__ import annotations

import re
from pathlib import Path

MEASURED = Path(__file__).resolve().parent / "measured-results.md"


def test_measured_results_documents_disposable_and_a11y_inventory() -> None:
    text = MEASURED.read_text(encoding="utf-8")
    assert "Disposable Temporal recovery" in text
    assert "Accessibility remaining inventory" in text
    assert re.search(r"(?i)do\s+\*?\*?not\*?\*?\s+invent", text)
    assert "WCAG" in text
    assert "production certification" in text.lower() or "not certification" in text.lower()
    assert "live Entra" in text or "Entra" in text
    unresolved = [line for line in text.splitlines() if line.strip().startswith("- [ ]")]
    assert len(unresolved) >= 6
    assert "test_disposable_recovery" in text or "disposable Temporal" in text.lower()
