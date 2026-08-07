import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCursorStreamLine, parseCursorStreamLines } from "./parse-events.js";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
);

describe("parseCursorStreamLine", () => {
  it("maps system init to execution_started", () => {
    expect(
      parseCursorStreamLine(
        '{"type":"system","subtype":"init","session_id":"s1","cwd":"/x","model":"m"}',
      ),
    ).toEqual([{ type: "execution_started", message: "Cursor session started" }]);
  });

  it("maps assistant text to progress", () => {
    expect(
      parseCursorStreamLine(
        '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Working on it"}]}}',
      ),
    ).toEqual([{ type: "progress", message: "Working on it" }]);
  });

  it("maps tool_call started to tool_activity", () => {
    expect(
      parseCursorStreamLine(
        '{"type":"tool_call","subtype":"started","call_id":"c1","tool_call":{"readToolCall":{"args":{"path":"a.ts"}}}}',
      ),
    ).toEqual([{ type: "tool_activity", message: "readToolCall a.ts" }]);
  });

  it("maps successful result to execution_completed", () => {
    expect(
      parseCursorStreamLine(
        '{"type":"result","subtype":"success","is_error":false,"result":"done"}',
      ),
    ).toEqual([{ type: "execution_completed", summary: "done" }]);
  });

  it("maps error result to execution_failed", () => {
    expect(
      parseCursorStreamLine(
        '{"type":"result","subtype":"error","is_error":true,"result":"boom"}',
      ),
    ).toEqual([{ type: "execution_failed", error: "boom" }]);
  });

  it("ignores blank lines, non-json, and user events", () => {
    expect(parseCursorStreamLine("")).toEqual([]);
    expect(parseCursorStreamLine("not-json")).toEqual([]);
    expect(
      parseCursorStreamLine(
        '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}',
      ),
    ).toEqual([]);
  });
});

describe("parseCursorStreamLines", () => {
  it("parses success fixture into AgentEvents", () => {
    const raw = fs.readFileSync(
      path.join(fixturesDir, "stream-success.jsonl"),
      "utf8",
    );
    const events = parseCursorStreamLines(raw);
    expect(events.map((e) => e.type)).toEqual([
      "execution_started",
      "progress",
      "tool_activity",
      "progress",
      "execution_completed",
    ]);
  });

  it("parses error fixture into AgentEvents", () => {
    const raw = fs.readFileSync(
      path.join(fixturesDir, "stream-error.jsonl"),
      "utf8",
    );
    const events = parseCursorStreamLines(raw);
    expect(events.map((e) => e.type)).toEqual([
      "execution_started",
      "progress",
      "execution_failed",
    ]);
    expect(events.at(-1)).toEqual({
      type: "execution_failed",
      error: "tool failed: write denied",
    });
  });
});
