import type { ElementSnapshot } from "../types.ts";

const DESTRUCTIVE_PATTERN =
  /\b(delete|remove|destroy|archive|deactivate|disable|sign out|logout|log out|purchase|buy|pay|checkout|confirm payment|save changes)\b/i;

export interface GuardrailResult {
  ok: boolean;
  message?: string;
}

export function evaluateClickGuardrail(element: ElementSnapshot, initialOrigin: string): GuardrailResult {
  if (element.href) {
    const hrefOrigin = new URL(element.href).origin;
    if (hrefOrigin !== initialOrigin) {
      return {
        ok: false,
        message: `Blocked cross-origin navigation to ${hrefOrigin}.`
      };
    }
  }

  const label = `${element.name} ${element.href ?? ""}`;
  if (DESTRUCTIVE_PATTERN.test(label)) {
    return {
      ok: false,
      message: `Blocked destructive-looking action: ${element.name || element.elementId}.`
    };
  }

  return { ok: true };
}
