import type { AgentEvent } from "@jarvis/core";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractAssistantText(message: unknown): string | null {
  if (!isObject(message)) return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (!isObject(item)) continue;
    if (item.type === "text" && typeof item.text === "string" && item.text) {
      parts.push(item.text);
    }
  }
  return parts.length > 0 ? parts.join("") : null;
}

function describeToolCall(toolCall: unknown): string {
  if (!isObject(toolCall)) return "tool";
  const keys = Object.keys(toolCall);
  const name = keys[0] ?? "tool";
  const payload = toolCall[name];
  if (!isObject(payload)) return name;
  const args = payload.args;
  if (!isObject(args)) return name;
  if (typeof args.path === "string") return `${name} ${args.path}`;
  if (typeof args.command === "string") return `${name} ${args.command}`;
  if (typeof args.query === "string") return `${name} ${args.query}`;
  return name;
}

/**
 * Parse one NDJSON line from `agent --print --output-format stream-json`.
 * Returns zero or more normalized AgentEvents.
 */
export function parseCursorStreamLine(line: string): AgentEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!isObject(parsed) || typeof parsed.type !== "string") return [];

  switch (parsed.type) {
    case "system": {
      if (parsed.subtype === "init") {
        return [
          {
            type: "execution_started",
            message: "Cursor session started",
          },
        ];
      }
      return [];
    }
    case "assistant": {
      const text = extractAssistantText(parsed.message);
      if (!text) return [];
      return [{ type: "progress", message: text }];
    }
    case "tool_call": {
      if (parsed.subtype !== "started") return [];
      return [
        {
          type: "tool_activity",
          message: describeToolCall(parsed.tool_call),
        },
      ];
    }
    case "result": {
      const summary =
        typeof parsed.result === "string" && parsed.result.length > 0
          ? parsed.result
          : undefined;
      const isError =
        parsed.is_error === true ||
        parsed.subtype === "error" ||
        parsed.subtype === "failure";
      if (isError) {
        return [
          {
            type: "execution_failed",
            error: summary ?? "Cursor agent reported an error",
          },
        ];
      }
      return [
        {
          type: "execution_completed",
          summary: summary ?? "Cursor agent completed",
        },
      ];
    }
    default:
      return [];
  }
}

export function parseCursorStreamLines(raw: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  for (const line of raw.split(/\r?\n/)) {
    events.push(...parseCursorStreamLine(line));
  }
  return events;
}
