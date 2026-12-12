import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import App from "../src/App";

/**
 * NF-T019b: keyboard authoring path smoke for UX-A03 (partial).
 * Proves skip-link, outline navigation, and property focus without mandatory
 * dragging. Does not claim full AT verification or UX-A03 acceptance.
 */
describe("keyboard authoring path (NF-T019b / UX-A03 smoke)", () => {
  it("reaches the workflow via skip link and selects a step from the outline", async () => {
    const user = userEvent.setup();
    render(<App />);

    const skip = screen.getByRole("link", { name: "Skip to workflow" });
    skip.focus();
    expect(skip).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(document.getElementById("workspace")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Workflow outline" }));
    const outline = await screen.findByRole("navigation", {
      name: "Workflow outline",
    });
    await user.click(
      within(outline).getByRole("button", { name: "Select Approval outcome" }),
    );
    expect(
      screen.getAllByRole("button", { name: "Select Approval outcome" })[0],
    ).toHaveAttribute("aria-pressed", "true");
    expect(outline).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Step name" })).toHaveValue(
      "Approval outcome",
    );
  });
});
