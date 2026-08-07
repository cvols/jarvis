import { describe, expect, it, vi } from "vitest";
import type { JarvisApi } from "./api.js";
import { runAnswer } from "./commands/answer.js";
import { runAsk } from "./commands/ask.js";
import { runComplete } from "./commands/complete.js";
import { runHistory } from "./commands/history.js";
import { runResume } from "./commands/resume.js";
import { runShow } from "./commands/show.js";
import { runStart } from "./commands/start.js";
import { runStatus } from "./commands/status.js";
import { formatAgentEvent } from "./render.js";
import type { AgentEvent, DecisionRecord, FeatureRecord, ExecutionRecord, ProjectRecord, EventRecord } from "@jarvis/core";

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

function feature(partial?: Partial<FeatureRecord>): FeatureRecord {
  return {
    id: "TCG-200",
    projectId: "reliq",
    status: "ready",
    observedSpecVersion: 1,
    branchName: "feature/TCG-200-x",
    worktreePath: "/tmp/wt",
    githubPrNumber: null,
    githubPrUrl: null,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...partial,
  };
}

function execution(partial?: Partial<ExecutionRecord>): ExecutionRecord {
  return {
    id: "exec-1",
    projectId: "reliq",
    featureId: "TCG-200",
    specVersion: 1,
    status: "running",
    agent: "cursor",
    model: "grok",
    adapterSessionRef: "sess",
    adapterKind: "cursor",
    worktreePath: "/tmp/wt",
    baseBranch: "dev",
    baseSha: "abc123",
    callbackTokenHash: "hash",
    runnerPid: null,
    runnerStartedAtMs: null,
    runnerFingerprint: null,
    startedAtMs: 1,
    endedAtMs: null,
    exitSummary: null,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...partial,
  };
}

function project(): ProjectRecord {
  return {
    id: "reliq",
    name: "Reliq",
    workspacePath: "/tmp/ws",
    repoPath: "/tmp/repo",
    defaultAgent: "cursor",
    defaultModel: "grok",
    createdAtMs: 1,
    updatedAtMs: 1,
  };
}

function decision(partial?: Partial<DecisionRecord>): DecisionRecord {
  return {
    id: "dec-1",
    projectId: "reliq",
    featureId: "TCG-200",
    executionId: "exec-1",
    specVersion: 1,
    status: "pending",
    type: "product",
    question: "Ship dark mode?",
    why: "scope",
    optionsJson: null,
    recommendation: null,
    repoContext: null,
    answer: null,
    answeredAtMs: null,
    workspacePath: null,
    scope: "feature",
    createdAtMs: 1,
    updatedAtMs: 1,
    ...partial,
  };
}

describe("CLI command handlers (fake api)", () => {
  it("start resolves project and calls api.start", async () => {
    const { lines, writer } = captureWriter();
    const api = {
      resolveProject: vi.fn(() => "reliq"),
      start: vi.fn(async () => ({
        feature: feature({ status: "awaiting_human_review" }),
        execution: execution({ status: "completed", exitSummary: "done" }),
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "start">;

    await runStart(api, { featureId: "TCG-200", project: "reliq" }, writer);

    expect(api.resolveProject).toHaveBeenCalledWith("reliq");
    expect(api.start).toHaveBeenCalledWith("reliq", "TCG-200");
    expect(lines[0]).toContain("started: TCG-200");
    expect(lines.some((l) => l.includes("awaiting_human_review"))).toBe(true);
  });

  it("status maps project view to lines", async () => {
    const { lines, writer } = captureWriter();
    const api = {
      resolveProject: vi.fn(() => "reliq"),
      status: vi.fn(async () => ({
        project: project(),
        features: [
          {
            feature: feature({ status: "needs_decision" }),
            pendingDecision: decision(),
            activeExecution: execution({ status: "blocked_on_decision" }),
          },
        ],
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "status">;

    await runStatus(api, {}, writer);

    expect(api.status).toHaveBeenCalledWith("reliq");
    expect(lines.join("\n")).toContain("TCG-200: needs_decision");
    expect(lines.join("\n")).toContain("pending decision dec-1");
  });

  it("show renders feature detail", async () => {
    const { lines, writer } = captureWriter();
    const api = {
      resolveProject: vi.fn(() => "reliq"),
      show: vi.fn(async () => ({
        project: project(),
        feature: feature({ status: "running" }),
        pendingDecision: null,
        executions: [execution()],
        decisions: [],
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "show">;

    await runShow(api, { featureId: "TCG-200" }, writer);
    expect(api.show).toHaveBeenCalledWith("reliq", "TCG-200");
    expect(lines.join("\n")).toContain("feature TCG-200 @ reliq");
    expect(lines.join("\n")).toContain("exec-1: running");
  });

  it("answer joins answer text and calls api.answer", async () => {
    const { lines, writer } = captureWriter();
    const api = {
      resolveProject: vi.fn(() => "reliq"),
      answer: vi.fn(async () => ({
        decision: decision({
          status: "answered",
          answer: "use option A",
          workspacePath: "features/TCG-200/decisions/x.md",
        }),
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "answer">;

    await runAnswer(
      api,
      {
        featureId: "TCG-200",
        decisionId: "dec-1",
        answer: "use option A",
      },
      writer,
    );

    expect(api.answer).toHaveBeenCalledWith({
      projectId: "reliq",
      featureId: "TCG-200",
      decisionId: "dec-1",
      answer: "use option A",
    });
    expect(lines.join("\n")).toContain("decision answered: dec-1");
  });

  it("resume and complete call lifecycle apis", async () => {
    const resumeApi = {
      resolveProject: vi.fn(() => "reliq"),
      resume: vi.fn(async () => ({
        feature: feature({ status: "awaiting_human_review" }),
        execution: execution({ status: "completed" }),
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "resume">;
    const completeApi = {
      resolveProject: vi.fn(() => "reliq"),
      complete: vi.fn(async () => ({
        feature: feature({ status: "complete" }),
      })),
    } satisfies Pick<JarvisApi, "resolveProject" | "complete">;

    const a = captureWriter();
    await runResume(resumeApi, { featureId: "TCG-200" }, a.writer);
    expect(resumeApi.resume).toHaveBeenCalledWith("reliq", "TCG-200");

    const b = captureWriter();
    await runComplete(completeApi, { featureId: "TCG-200" }, b.writer);
    expect(completeApi.complete).toHaveBeenCalledWith("reliq", "TCG-200");
    expect(b.lines[0]).toContain("completed: TCG-200");
  });

  it("history renders events", async () => {
    const { lines, writer } = captureWriter();
    const events: EventRecord[] = [
      {
        id: "e1",
        projectId: "reliq",
        featureId: "TCG-200",
        executionId: "exec-1",
        type: "execution_started",
        payloadJson: "{}",
        createdAtMs: 1_700_000_000_000,
      },
    ];
    const api = {
      resolveProject: vi.fn(() => "reliq"),
      history: vi.fn(async () => events),
    } satisfies Pick<JarvisApi, "resolveProject" | "history">;

    await runHistory(api, { featureId: "TCG-200" }, writer);
    expect(api.history).toHaveBeenCalledWith("reliq", "TCG-200");
    expect(lines[0]).toContain("execution_started");
  });

  it("ask reads trusted env and never takes --feature", async () => {
    const { lines, writer } = captureWriter();
    const api = {
      ask: vi.fn(async () => ({
        decision: decision(),
      })),
    } satisfies Pick<JarvisApi, "ask">;

    await runAsk(
      api,
      {
        type: "product",
        question: "Ship it?",
        why: "scope",
        options: ["yes", "no"],
      },
      {
        JARVIS_PROJECT: "reliq",
        JARVIS_FEATURE_ID: "TCG-200",
        JARVIS_EXECUTION_ID: "exec-1",
        JARVIS_CALLBACK_TOKEN: "tok",
      },
      writer,
    );

    expect(api.ask).toHaveBeenCalledWith({
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: "exec-1",
      token: "tok",
      type: "product",
      question: "Ship it?",
      why: "scope",
      options: ["yes", "no"],
      recommendation: undefined,
      repoContext: undefined,
    });
    expect(lines[0]).toContain("decision requested: dec-1");
  });

  it("ask rejects missing trusted env", async () => {
    const { writer } = captureWriter();
    const api = {
      ask: vi.fn(),
    } satisfies Pick<JarvisApi, "ask">;

    await expect(
      runAsk(
        api,
        { type: "product", question: "x" },
        { JARVIS_PROJECT: "reliq" },
        writer,
      ),
    ).rejects.toThrow(/JARVIS_FEATURE_ID/);
    expect(api.ask).not.toHaveBeenCalled();
  });
});

describe("formatAgentEvent", () => {
  const cases: Array<[AgentEvent, string]> = [
    [{ type: "execution_started", message: "go" }, "[TCG-200] started - go"],
    [{ type: "progress", message: "wiring auth" }, "[TCG-200] progress: wiring auth"],
    [{ type: "tool_activity", message: "edit a.ts" }, "[TCG-200] tool: edit a.ts"],
    [
      { type: "execution_completed", summary: "ok" },
      "[TCG-200] completed - ok",
    ],
    [{ type: "execution_failed", error: "boom" }, "[TCG-200] failed - boom"],
    [
      { type: "execution_interrupted", reason: "dead" },
      "[TCG-200] interrupted - dead",
    ],
  ];

  for (const [event, expected] of cases) {
    it(`maps ${event.type}`, () => {
      expect(formatAgentEvent(event, { featureId: "TCG-200" })).toBe(expected);
    });
  }
});
