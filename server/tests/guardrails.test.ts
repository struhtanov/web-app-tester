import { describe, expect, it } from "vitest";
import { evaluateClickGuardrail } from "../src/explorer/guardrails.ts";
import type { ElementSnapshot } from "../src/types.ts";

describe("click guardrails", () => {
  it("allows same-origin read-only navigation", () => {
    expect(
      evaluateClickGuardrail(element({ name: "Settings", href: "https://app.test/settings" }), "https://app.test")
    ).toEqual({ ok: true });
  });

  it("blocks cross-origin navigation", () => {
    const result = evaluateClickGuardrail(
      element({ name: "Docs", href: "https://external.test/docs" }),
      "https://app.test"
    );

    expect(result.ok).toBe(false);
    expect(result.message).toContain("Blocked cross-origin navigation");
  });

  it("blocks destructive-looking actions", () => {
    const result = evaluateClickGuardrail(element({ name: "Delete project" }), "https://app.test");

    expect(result.ok).toBe(false);
    expect(result.message).toContain("Blocked destructive-looking action");
  });

  it("allows harmless local submit/create actions", () => {
    expect(evaluateClickGuardrail(element({ name: "Add book" }), "https://app.test")).toEqual({ ok: true });
    expect(evaluateClickGuardrail(element({ name: "Submit search" }), "https://app.test")).toEqual({ ok: true });
  });
});

function element(overrides: Partial<ElementSnapshot>): ElementSnapshot {
  return {
    elementId: "el_1",
    tag: "button",
    role: "button",
    name: "",
    href: null,
    disabled: false,
    visible: true,
    ...overrides
  };
}
