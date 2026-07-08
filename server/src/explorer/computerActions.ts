import type { ActionTraceEntry } from "../types.ts";

export type ComputerAction =
  | ComputerClickAction
  | ComputerDoubleClickAction
  | ComputerDragAction
  | ComputerKeypressAction
  | ComputerMoveAction
  | ComputerScreenshotAction
  | ComputerScrollAction
  | ComputerTypeAction
  | ComputerWaitAction;

export interface ComputerClickAction {
  type: "click";
  x: number;
  y: number;
  button?: string;
  keys?: string[];
}

export interface ComputerDoubleClickAction {
  type: "double_click";
  x: number;
  y: number;
  button?: string;
  keys?: string[];
}

export interface ComputerDragAction {
  type: "drag";
  path: Array<CoordinatePair | CoordinateObject>;
  keys?: string[];
}

export interface ComputerKeypressAction {
  type: "keypress";
  keys: string[];
}

export interface ComputerMoveAction {
  type: "move";
  x: number;
  y: number;
  keys?: string[];
}

export interface ComputerScreenshotAction {
  type: "screenshot";
}

export interface ComputerScrollAction {
  type: "scroll";
  x: number;
  y: number;
  scroll_x?: number;
  scroll_y?: number;
  scrollX?: number;
  scrollY?: number;
  keys?: string[];
}

export interface ComputerTypeAction {
  type: "type";
  text: string;
}

export interface ComputerWaitAction {
  type: "wait";
}

type CoordinatePair = [number, number];
interface CoordinateObject {
  x: number;
  y: number;
}

export function normalizeComputerActions(item: unknown): ComputerAction[] {
  const maybeActions = (item as { actions?: unknown }).actions;
  if (Array.isArray(maybeActions)) {
    return maybeActions.filter(isComputerAction);
  }

  const maybeAction = (item as { action?: unknown }).action;
  return isComputerAction(maybeAction) ? [maybeAction] : [];
}

export function isComputerCallItem(item: unknown): item is {
  type: "computer_call";
  call_id: string;
  action?: ComputerAction;
  actions?: ComputerAction[];
  pending_safety_checks?: Array<{ id: string; code?: string; message?: string }>;
} {
  return (
    typeof item === "object" &&
    item !== null &&
    (item as { type?: unknown }).type === "computer_call" &&
    typeof (item as { call_id?: unknown }).call_id === "string"
  );
}

export function isComputerAction(value: unknown): value is ComputerAction {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string" &&
    [
      "click",
      "double_click",
      "drag",
      "keypress",
      "move",
      "screenshot",
      "scroll",
      "type",
      "wait"
    ].includes((value as { type: string }).type)
  );
}

export function computerActionType(action: ComputerAction): string {
  return `computer_${action.type}`;
}

export function describeComputerAction(action: ComputerAction): string {
  switch (action.type) {
    case "click":
      return `${action.button ?? "left"} click at ${action.x},${action.y}`;
    case "double_click":
      return `double click at ${action.x},${action.y}`;
    case "drag": {
      const path = normalizeDragPath(action.path);
      const first = path[0];
      const last = path[path.length - 1];
      return first && last ? `drag from ${first[0]},${first[1]} to ${last[0]},${last[1]}` : "drag";
    }
    case "keypress":
      return `keypress ${action.keys.join("+")}`;
    case "move":
      return `move to ${action.x},${action.y}`;
    case "screenshot":
      return "screenshot requested";
    case "scroll": {
      const { deltaX, deltaY } = computerScrollDelta(action);
      return `scroll at ${action.x},${action.y} by ${deltaX},${deltaY}`;
    }
    case "type":
      return "type text";
    case "wait":
      return "wait";
  }
}

export function computerTraceMetadata(action: ComputerAction): Partial<ActionTraceEntry> {
  switch (action.type) {
    case "click":
    case "double_click":
      return {
        x: action.x,
        y: action.y,
        button: action.button ?? "left"
      };
    case "move":
      return {
        x: action.x,
        y: action.y
      };
    case "scroll": {
      const { deltaX, deltaY } = computerScrollDelta(action);
      return {
        x: action.x,
        y: action.y,
        deltaX,
        deltaY
      };
    }
    case "keypress":
      return {
        key: action.keys.join("+")
      };
    case "type":
      return {
        input: action.text
      };
    default:
      return {};
  }
}

export function computerActionInput(action: ComputerAction): string | undefined {
  if (action.type === "type") {
    return action.text;
  }

  if (action.type === "keypress") {
    return action.keys.join("+");
  }

  return undefined;
}

export function computerScrollDelta(action: ComputerScrollAction): { deltaX: number; deltaY: number } {
  return {
    deltaX: action.scroll_x ?? action.scrollX ?? 0,
    deltaY: action.scroll_y ?? action.scrollY ?? 0
  };
}

export function normalizeDragPath(path: ComputerDragAction["path"]): CoordinatePair[] {
  if (!Array.isArray(path)) {
    throw new Error("drag action requires a path array");
  }

  return path.map((point) => {
    if (Array.isArray(point) && point.length >= 2) {
      return [point[0], point[1]];
    }

    if (point && typeof point === "object" && "x" in point && "y" in point) {
      return [point.x, point.y];
    }

    throw new Error("drag path entries must be coordinate pairs or {x, y} objects");
  });
}

export function normalizeKey(key: string): string {
  const normalized = key.toLowerCase();
  const keyMap: Record<string, string> = {
    alt: "Alt",
    arrowdown: "ArrowDown",
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    arrowup: "ArrowUp",
    backspace: "Backspace",
    cmd: "Meta",
    command: "Meta",
    control: "Control",
    ctrl: "Control",
    del: "Delete",
    delete: "Delete",
    end: "End",
    enter: "Enter",
    esc: "Escape",
    escape: "Escape",
    home: "Home",
    pagedown: "PageDown",
    pageup: "PageUp",
    meta: "Meta",
    option: "Alt",
    return: "Enter",
    shift: "Shift",
    space: " ",
    tab: "Tab"
  };

  return keyMap[normalized] ?? key;
}

export function normalizeMouseButton(button: string | undefined): "left" | "right" | "middle" {
  if (button === "right") {
    return "right";
  }

  if (button === "wheel" || button === "middle") {
    return "middle";
  }

  return "left";
}
