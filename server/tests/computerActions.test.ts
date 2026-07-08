import { describe, expect, it } from "vitest";
import {
  computerActionType,
  computerScrollDelta,
  computerTraceMetadata,
  normalizeComputerActions,
  normalizeDragPath,
  normalizeKey,
  normalizeMouseButton
} from "../src/explorer/computerActions.ts";

describe("computer action helpers", () => {
  it("normalizes current and preview computer call shapes", () => {
    expect(normalizeComputerActions({ action: { type: "screenshot" } })).toEqual([{ type: "screenshot" }]);
    expect(
      normalizeComputerActions({
        actions: [
          { type: "click", x: 10, y: 20, button: "left" },
          { type: "type", text: "book" }
        ]
      })
    ).toHaveLength(2);
  });

  it("maps action metadata into report-friendly trace fields", () => {
    const action = { type: "scroll" as const, x: 10, y: 20, scrollX: 0, scrollY: 400 };

    expect(computerActionType(action)).toBe("computer_scroll");
    expect(computerScrollDelta(action)).toEqual({ deltaX: 0, deltaY: 400 });
    expect(computerTraceMetadata(action)).toMatchObject({
      x: 10,
      y: 20,
      deltaX: 0,
      deltaY: 400
    });
  });

  it("normalizes keys, mouse buttons, and drag paths", () => {
    expect(normalizeKey("cmd")).toBe("Meta");
    expect(normalizeKey("END")).toBe("End");
    expect(normalizeMouseButton("wheel")).toBe("middle");
    expect(normalizeDragPath([[1, 2], { x: 3, y: 4 }])).toEqual([
      [1, 2],
      [3, 4]
    ]);
  });
});
