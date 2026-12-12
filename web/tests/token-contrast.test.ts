import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Relative luminance per WCAG 2.x relative-luminance formula. */
function luminance(hex: string): number {
  const raw = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(raw.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(foreground: string, background: string): number {
  const darker = Math.min(luminance(foreground), luminance(background));
  const lighter = Math.max(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

function tokenValue(source: string, name: string): string {
  const match = source.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!match) throw new Error(`Missing token --${name}`);
  return match[1]!;
}

const tokens = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/tokens.css"),
  "utf8",
);

describe("semantic token contrast (NF-T017b smoke)", () => {
  it("keeps ordinary text tokens at least 4.5:1 on white and surface", () => {
    const surface = tokenValue(tokens, "surface");
    const white = "#ffffff";
    for (const name of [
      "ink",
      "muted",
      "teal",
      "accent",
      "success",
      "danger",
      "focus",
    ] as const) {
      const color = tokenValue(tokens, name);
      expect(
        contrastRatio(color, white),
        `--${name} ${color} on white`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(color, surface),
        `--${name} ${color} on surface ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
