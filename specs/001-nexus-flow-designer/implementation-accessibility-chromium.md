# Chromium accessibility + design-freeze remainder (NF-T017c / NF-T018b / NF-T019b / NF-T020a)

Branch: `feature/ux-design-freeze-remainder-59e3`. Continues
[implementation-accessibility-readiness.md](implementation-accessibility-readiness.md)
without claiming WCAG certification or Figma UX-T001–006 freeze.

## Bounded scope

1. Chromium axe smoke on the sample workspace (`web/e2e/accessibility-readiness.spec.ts`)
   with color-contrast enabled; `target-size` disabled and residual dense-canvas overlap
   recorded as open
2. Expand canvas port/edge hit areas to 24×24 while keeping compact visual discs
3. Expand jsdom axe shells to Connections / Admin / Promote / Prod
4. Code design-system component catalog (**NF-T018b**) and provisional handoff register
   (**NF-T020a**) in [design-handoff.md](design-handoff.md)
5. Keyboard authoring path smoke for UX-A03 partial (**NF-T019b**)

## Verification

```sh
cd web && npm test -- tests/token-contrast.test.ts tests/accessibility.readiness.test.tsx tests/keyboard-authoring-path.test.tsx
cd web && npm run test:e2e -- e2e/accessibility-readiness.spec.ts
```

## Explicitly not claimed

- WCAG 2.2 AA certification (canvas `target-size` still open; no AT sessions)
- Figma shared-library freeze or user-reviewed UX-T006 (**NF-T018**–**NF-T020** parents open)
- Capacity / RTO / RPO / production-provider readiness

Parents **NF-T017** / **NF-T018**–**NF-T020** remain open. Nested **NF-T017c**,
**NF-T018b**, **NF-T019b**, and **NF-T020a** are checked for this increment only.
