import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { INFO_ENV } from "./stack";

export interface Stack {
  url: string;
  organization_id: string;
  environment_id: string;
  token: string;
  fixture_digests: Record<string, string>;
  uat_grants?: string[];
}

export function stack(): Stack {
  const path = process.env[INFO_ENV];
  if (!path) throw new Error("Live stack was not started");
  return JSON.parse(readFileSync(path, "utf-8")) as Stack;
}

export function oidOf(token: string): string {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
    .oid as string;
}

export async function addCursor(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      const dot = document.createElement("div");
      dot.setAttribute("aria-hidden", "true");
      dot.style.cssText =
        "position:fixed;z-index:2147483647;pointer-events:none;width:18px;height:18px;border-radius:50%;background:rgba(220,38,38,.75);border:2px solid #fff;transform:translate(-50%,-50%);left:-40px;top:-40px";
      document.body.appendChild(dot);
      window.addEventListener(
        "mousemove",
        (event) => {
          dot.style.left = `${event.clientX}px`;
          dot.style.top = `${event.clientY}px`;
        },
        true,
      );
    });
  });
}

export async function click(locator: Locator) {
  await locator.hover();
  await locator.click();
}

export async function api<T = unknown>(
  info: Stack,
  path: string,
  init: RequestInit = {},
  environmentId = info.environment_id,
): Promise<{ status: number; body: T }> {
  const response = await fetch(
    `${info.url}/api/v1/organizations/${info.organization_id}/environments/${environmentId}${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      },
    },
  );
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as T,
  };
}
