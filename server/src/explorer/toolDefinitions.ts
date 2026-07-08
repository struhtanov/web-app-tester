export const explorerTools = [
  {
    type: "function",
    name: "observe_page",
    description:
      "Inspect the current page. Returns URL, title, visible body text, clickable/input elements, and newly observed browser errors.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "screenshot",
    description:
      "Capture the current screen. Use this when the page state is meaningful or after navigation/interactions reveal a new screen.",
    parameters: {
      type: "object",
      properties: {
        note: {
          type: "string",
          description: "Short reason this screen is being captured."
        }
      },
      required: ["note"],
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "click",
    description:
      "Click an element by elementId from observe_page. Same-origin safe-mode guardrails may block unsafe/destructive-looking clicks.",
    parameters: {
      type: "object",
      properties: {
        elementId: {
          type: "string",
          description: "Element id returned by observe_page, such as el_3."
        },
        reason: {
          type: "string",
          description: "Short reason for clicking this element."
        }
      },
      required: ["elementId", "reason"],
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "type",
    description: "Fill text into an input-like element by elementId from observe_page.",
    parameters: {
      type: "object",
      properties: {
        elementId: {
          type: "string"
        },
        text: {
          type: "string"
        },
        reason: {
          type: "string"
        }
      },
      required: ["elementId", "text", "reason"],
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "press",
    description: "Press a keyboard key, such as Enter, Escape, Tab, ArrowDown, or Space.",
    parameters: {
      type: "object",
      properties: {
        key: {
          type: "string"
        },
        reason: {
          type: "string"
        }
      },
      required: ["key", "reason"],
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "scroll",
    description: "Scroll the page to reveal more content.",
    parameters: {
      type: "object",
      properties: {
        direction: {
          type: "string",
          enum: ["down", "up"]
        },
        amount: {
          type: "string",
          enum: ["small", "medium", "large"]
        },
        reason: {
          type: "string"
        }
      },
      required: ["direction", "amount", "reason"],
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "get_errors",
    description: "Return all console errors/warnings, page exceptions, and failed network requests observed so far.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false
    },
    strict: true
  },
  {
    type: "function",
    name: "finish",
    description: "Finish exploration and provide the final numbered scenario summary.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description:
            "User-readable numbered scenario list, e.g. '1. Add a book - failed. Reason: page exception ...'."
        }
      },
      required: ["summary"],
      additionalProperties: false
    },
    strict: true
  }
] as const;
