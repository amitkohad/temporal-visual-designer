# Accessibility readiness smoke (NF-T017b)

Branch: `feature/ux-a11y-readiness-59e3`. Complements the fake-port readiness slice in
[implementation-readiness-slice.md](implementation-readiness-slice.md). Advances
design-handoff inventory under **NF-T018a** / **NF-T019a** without closing Figma gates.

## Bounded scope

1. Semantic text-token contrast unit proof (`web/tests/token-contrast.test.ts`)
2. axe-core jsdom smoke on Sample / Tasks / Forms / Debugger connect shells
   (`web/tests/accessibility.readiness.test.tsx`; color-contrast disabled in jsdom)
3. Remediate `--accent` / `--teal` text contrast to `#007a86` (≥4.5:1 on white and `--surface`)
4. Record screen-state ownership and static-vs-shipped coverage in
   [design-handoff.md](design-handoff.md)
5. Publish measurements in
   [`nexusflow/tests/readiness/measured-results.md`](../../nexusflow/tests/readiness/measured-results.md)

## Verification

```sh
cd web && npm test -- tests/token-contrast.test.ts tests/accessibility.readiness.test.tsx
```

## Explicitly not claimed

- WCAG 2.2 AA certification or assistive-technology sign-off
- Figma UX-T001–006 freeze (**NF-T018**–**NF-T020** parents remain open)
- Capacity / RTO / RPO / production-provider readiness
- Closure of representative-user usability review (UX-T005)

Parent **NF-T017** remains open. Nested **NF-T017b**, **NF-T018a**, and **NF-T019a** are
checked for this increment only. Chromium contrast smoke and design-freeze remainder
continue under [implementation-accessibility-chromium.md](implementation-accessibility-chromium.md)
(**NF-T017c** / **NF-T018b** / **NF-T019b** / **NF-T020a**).
