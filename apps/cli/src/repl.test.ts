import { describe, expect, it, vi } from "vitest";
import type { JarvisApi } from "./api.js";
import {
  dispatchReplCommand,
  formatReplHelp,
  parseReplLine,
} from "./repl.js";

function captureWriter() {
  const lines: string[] = [];
  return {
    lines,
    writer: {
      writeLine(line: string) {
        lines.push(line);
      },
    },
  };
}

function fakeApi(overrides?: Partial<JarvisApi>): JarvisApi {
  return {
    resolveProject: vi.fn((flag?: string) => flag ?? "reliq"),
    registerProject: vi.fn(),
    start: vi.fn(),
    resume: vi.fn(),
    complete: vi.fn(),
    answer: vi.fn(),
    ask: vi.fn(),
    status: vi.fn(),
    show: vi.fn(),
    history: vi.fn(),
    ...overrides,
  };
}

describe("parseReplLine", () => {
  it("parses empty / whitespace as empty", () => {
    expect(parseReplLine("")).toEqual({ kind: "empty" });
    expect(parseReplLine("   ")).toEqual({ kind: "empty" });
  });

  it("parses status with optional --project", () => {
    expect(parseReplLine("status")).toEqual({ kind: "status" });
    expect(parseReplLine("status --project reliq")).toEqual({
      kind: "status",
      project: "reliq",
    });
  });

  it("parses id commands", () => {
    expect(parseReplLine("show TCG-200")).toEqual({
      kind: "show",
      featureId: "TCG-200",
    });
    expect(parseReplLine("start TCG-200 --project reliq")).toEqual({
      kind: "start",
      featureId: "TCG-200",
      project: "reliq",
    });
    expect(parseReplLine("resume TCG-200")).toEqual({
      kind: "resume",
      featureId: "TCG-200",
    });
    expect(parseReplLine("complete TCG-200")).toEqual({
      kind: "complete",
      featureId: "TCG-200",
    });
    expect(parseReplLine("history TCG-200")).toEqual({
      kind: "history",
      featureId: "TCG-200",
    });
  });

  it("parses answer with optional --decision and multi-word text", () => {
    expect(parseReplLine("answer TCG-200 ship it")).toEqual({
      kind: "answer",
      featureId: "TCG-200",
      answer: "ship it",
    });
    expect(
      parseReplLine("answer TCG-200 --decision dec-1 go with dark mode"),
    ).toEqual({
      kind: "answer",
      featureId: "TCG-200",
      decisionId: "dec-1",
      answer: "go with dark mode",
    });
  });

  it("parses help and exit", () => {
    expect(parseReplLine("help")).toEqual({ kind: "help" });
    expect(parseReplLine("exit")).toEqual({ kind: "exit" });
    expect(parseReplLine("quit")).toEqual({ kind: "exit" });
  });

  it("returns errors for missing args and unknown commands", () => {
    expect(parseReplLine("show").kind).toBe("error");
    expect(parseReplLine("answer TCG-200").kind).toBe("error");
    const ask = parseReplLine("ask --type product");
    expect(ask.kind).toBe("error");
    if (ask.kind === "error") {
      expect(ask.message).toMatch(/ask/i);
    }
    const unknown = parseReplLine("nope");
    expect(unknown.kind).toBe("error");
    if (unknown.kind === "error") {
      expect(unknown.message).toMatch(/unknown/i);
    }
  });
});

describe("dispatchReplCommand", () => {
  it("routes to the same command handlers via api façade", async () => {
    const api = fakeApi({
      status: vi.fn(async () => ({
        project: {
          id: "reliq",
          name: "Reliq",
          workspacePath: "/ws",
          repoPath: "/repo",
          defaultAgent: "cursor",
          defaultModel: "grok",
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        features: [],
      })),
      show: vi.fn(async () => ({
        project: {
          id: "reliq",
          name: "Reliq",
          workspacePath: "/ws",
          repoPath: "/repo",
          defaultAgent: "cursor",
          defaultModel: "grok",
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        feature: {
          id: "TCG-200",
          projectId: "reliq",
          status: "ready" as const,
          observedSpecVersion: 1,
          branchName: null,
          worktreePath: null,
          githubPrNumber: null,
          githubPrUrl: null,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        pendingDecision: null,
        executions: [],
        decisions: [],
      })),
      start: vi.fn(async () => ({
        feature: {
          id: "TCG-200",
          projectId: "reliq",
          status: "running" as const,
          observedSpecVersion: 1,
          branchName: "feature/TCG-200",
          worktreePath: "/wt",
          githubPrNumber: null,
          githubPrUrl: null,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        execution: {
          id: "exec-1",
          projectId: "reliq",
          featureId: "TCG-200",
          specVersion: 1,
          status: "running" as const,
          agent: "cursor",
          model: "grok",
          adapterSessionRef: "s",
          adapterKind: "cursor",
          worktreePath: "/wt",
          callbackTokenHash: "h",
          runnerPid: null,
          runnerStartedAtMs: null,
          runnerFingerprint: null,
          startedAtMs: 1,
          endedAtMs: null,
          exitSummary: null,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
      })),
      answer: vi.fn(async () => ({
        decision: {
          id: "dec-1",
          projectId: "reliq",
          featureId: "TCG-200",
          executionId: "exec-1",
          specVersion: 1,
          status: "answered" as const,
          type: "product",
          question: "q",
          why: null,
          optionsJson: null,
          recommendation: null,
          repoContext: null,
          answer: "yes",
          answeredAtMs: 2,
          workspacePath: "/ws/d.md",
          scope: "feature" as const,
          createdAtMs: 1,
          updatedAtMs: 2,
        },
      })),
      resume: vi.fn(async () => ({
        feature: {
          id: "TCG-200",
          projectId: "reliq",
          status: "running" as const,
          observedSpecVersion: 1,
          branchName: "feature/TCG-200",
          worktreePath: "/wt",
          githubPrNumber: null,
          githubPrUrl: null,
          createdAtMs: 1,
          updatedAtMs: 1,
        },
        execution: {
          id: "exec-2",
          projectId: "reliq",
          featureId: "TCG-200",
          specVersion: 1,
          status: "running" as const,
          agent: "cursor",
          model: "grok",
          adapterSessionRef: "s2",
          adapterKind: "cursor",
          worktreePath: "/wt",
          callbackTokenHash: "h",
          runnerPid: null,
          runnerStartedAtMs: null,
          runnerFingerprint: null,
          startedAtMs: 3,
          endedAtMs: null,
          exitSummary: null,
          createdAtMs: 3,
          updatedAtMs: 3,
        },
      })),
      complete: vi.fn(async () => ({
        feature: {
          id: "TCG-200",
          projectId: "reliq",
          status: "completed" as const,
          observedSpecVersion: 1,
          branchName: "feature/TCG-200",
          worktreePath: "/wt",
          githubPrNumber: 1,
          githubPrUrl: "https://example/pr/1",
          createdAtMs: 1,
          updatedAtMs: 4,
        },
      })),
      history: vi.fn(async () => []),
    });
    const { writer, lines } = captureWriter();

    expect(await dispatchReplCommand(api, parseReplLine("status"), writer)).toBe(
      "continue",
    );
    expect(api.status).toHaveBeenCalledWith("reliq");

    expect(
      await dispatchReplCommand(api, parseReplLine("show TCG-200"), writer),
    ).toBe("continue");
    expect(api.show).toHaveBeenCalledWith("reliq", "TCG-200");

    expect(
      await dispatchReplCommand(api, parseReplLine("start TCG-200"), writer),
    ).toBe("continue");
    expect(api.start).toHaveBeenCalledWith("reliq", "TCG-200");

    expect(
      await dispatchReplCommand(
        api,
        parseReplLine("answer TCG-200 --decision dec-1 ship it"),
        writer,
      ),
    ).toBe("continue");
    expect(api.answer).toHaveBeenCalledWith({
      projectId: "reliq",
      featureId: "TCG-200",
      decisionId: "dec-1",
      answer: "ship it",
    });

    expect(
      await dispatchReplCommand(api, parseReplLine("resume TCG-200"), writer),
    ).toBe("continue");
    expect(api.resume).toHaveBeenCalledWith("reliq", "TCG-200");

    expect(
      await dispatchReplCommand(api, parseReplLine("complete TCG-200"), writer),
    ).toBe("continue");
    expect(api.complete).toHaveBeenCalledWith("reliq", "TCG-200");

    expect(
      await dispatchReplCommand(api, parseReplLine("history TCG-200"), writer),
    ).toBe("continue");
    expect(api.history).toHaveBeenCalledWith("reliq", "TCG-200");

    expect(await dispatchReplCommand(api, parseReplLine("help"), writer)).toBe(
      "continue",
    );
    expect(lines.some((l) => l.includes("status"))).toBe(true);

    expect(await dispatchReplCommand(api, parseReplLine("exit"), writer)).toBe(
      "exit",
    );
    expect(await dispatchReplCommand(api, parseReplLine(""), writer)).toBe(
      "continue",
    );
  });

  it("writes parse errors and continues", async () => {
    const api = fakeApi();
    const { writer, lines } = captureWriter();
    const result = await dispatchReplCommand(
      api,
      parseReplLine("unknown-cmd"),
      writer,
    );
    expect(result).toBe("continue");
    expect(lines[0]).toMatch(/unknown/i);
  });
});

describe("formatReplHelp", () => {
  it("lists orchestration commands", () => {
    const help = formatReplHelp().join("\n");
    for (const cmd of [
      "status",
      "show",
      "start",
      "answer",
      "resume",
      "complete",
      "history",
      "help",
      "exit",
    ]) {
      expect(help).toContain(cmd);
    }
    expect(help).toContain("jarvis project register");
    expect(help).not.toMatch(/product brain/i);
  });
});
