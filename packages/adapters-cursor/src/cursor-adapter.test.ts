import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ResumeExecutionInput,
  StartExecutionInput,
} from "@jarvis/core";
import {
  createCursorAgentAdapter,
  type CursorExec,
  type CursorSpawn,
} from "./cursor-adapter.js";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
);

function baseStartInput(
  overrides: Partial<StartExecutionInput> = {},
): StartExecutionInput {
  return {
    executionId: "exec-1",
    workspacePath: "/tmp/worktrees/reliq/TCG-200",
    spec: {
      featureId: "TCG-200",
      title: "Feature title",
      specVersion: 1,
      body: "# Spec body",
      productStatus: "approved",
    },
    agent: "cursor",
    model: "gpt-5",
    callbackContext: {
      projectId: "proj-1",
      featureId: "TCG-200",
      executionId: "exec-1",
      token: "tok-secret",
    },
    ...overrides,
  };
}

function baseResumeInput(
  overrides: Partial<ResumeExecutionInput> = {},
): ResumeExecutionInput {
  return {
    executionId: "exec-1",
    sessionRef: "chat-abc-123",
    workspacePath: "/tmp/worktrees/reliq/TCG-200",
    spec: {
      featureId: "TCG-200",
      title: "Feature title",
      specVersion: 1,
      body: "# Spec body",
      productStatus: "approved",
    },
    answer: {
      decisionId: "dec-1",
      answer: "Use option A",
      answeredAtMs: 1_700_000_000_000,
      question: "Which approach?",
      type: "product",
    },
    callbackContext: {
      projectId: "proj-1",
      featureId: "TCG-200",
      executionId: "exec-1",
      token: "tok-secret",
    },
    ...overrides,
  };
}

function fakeChildFromStdout(stdoutText: string, exitCode = 0) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough;
    stderr: PassThrough;
  };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  queueMicrotask(() => {
    child.stdout.write(stdoutText);
    child.stdout.end();
    child.stderr.end();
    // Defer close one tick after end so stdout consumers can attach first.
    queueMicrotask(() => {
      child.emit("close", exitCode, null);
    });
  });
  return child;
}

async function collectEvents(
  events: AsyncIterable<{ type: string }>,
): Promise<Array<{ type: string }>> {
  const out: Array<{ type: string }> = [];
  for await (const event of events) {
    out.push(event);
  }
  return out;
}

describe("createCursorAgentAdapter", () => {
  it("exposes kind cursor", () => {
    const adapter = createCursorAgentAdapter({
      agentBin: "agent",
      exec: vi.fn(),
      spawn: vi.fn(),
    });
    expect(adapter.kind).toBe("cursor");
  });

  it("start: create-chat then print/resume with workspace and callback env", async () => {
    const exec = vi.fn<CursorExec>().mockResolvedValue({
      stdout: "chat-abc-123\n",
      stderr: "",
    });
    const fixture = fs.readFileSync(
      path.join(fixturesDir, "stream-success.jsonl"),
      "utf8",
    );
    const spawn = vi.fn<CursorSpawn>().mockImplementation(() =>
      fakeChildFromStdout(`${fixture}\n`),
    );

    const adapter = createCursorAgentAdapter({
      agentBin: "/usr/local/bin/agent",
      exec,
      spawn,
    });

    const run = await adapter.start(baseStartInput());
    expect(run.sessionRef).toBe("chat-abc-123");

    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec.mock.calls[0]?.[0]).toBe("/usr/local/bin/agent");
    expect(exec.mock.calls[0]?.[1]).toEqual(["create-chat"]);

    expect(spawn).toHaveBeenCalledTimes(1);
    const [bin, args, opts] = spawn.mock.calls[0]!;
    expect(bin).toBe("/usr/local/bin/agent");
    expect(args).toContain("--print");
    expect(args).toContain("--resume");
    expect(args).toContain("chat-abc-123");
    expect(args).toContain("--workspace");
    expect(args).toContain("/tmp/worktrees/reliq/TCG-200");
    expect(args).toContain("--model");
    expect(args).toContain("gpt-5");
    expect(args).toContain("--output-format");
    expect(args).toContain("stream-json");
    expect(args).not.toContain("--worktree");
    expect(args).not.toContain("-w");

    const prompt = args.at(-1)!;
    expect(prompt).toContain("TCG-200");
    expect(prompt).toContain("# Spec body");
    expect(prompt).toMatch(/jarvis ask/i);
    expect(prompt).toMatch(/stop immediately/i);

    expect(opts?.env?.JARVIS_PROJECT).toBe("proj-1");
    expect(opts?.env?.JARVIS_FEATURE_ID).toBe("TCG-200");
    expect(opts?.env?.JARVIS_EXECUTION_ID).toBe("exec-1");
    expect(opts?.env?.JARVIS_CALLBACK_TOKEN).toBe("tok-secret");

    const events = await collectEvents(run.events);
    expect(events.map((e) => e.type)).toEqual([
      "execution_started",
      "progress",
      "tool_activity",
      "progress",
      "execution_completed",
    ]);
  });

  it("resume: reuses sessionRef, injects answer, maps callback env", async () => {
    const exec = vi.fn<CursorExec>();
    const fixture = fs.readFileSync(
      path.join(fixturesDir, "stream-success.jsonl"),
      "utf8",
    );
    const spawn = vi.fn<CursorSpawn>().mockImplementation(() =>
      fakeChildFromStdout(`${fixture}\n`),
    );

    const adapter = createCursorAgentAdapter({
      agentBin: "agent",
      exec,
      spawn,
    });

    const run = await adapter.resume(baseResumeInput());
    expect(run.sessionRef).toBe("chat-abc-123");
    expect(exec).not.toHaveBeenCalled();

    const [, args, opts] = spawn.mock.calls[0]!;
    expect(args).toContain("--resume");
    expect(args).toContain("chat-abc-123");
    expect(args).toContain("--workspace");
    expect(args).not.toContain("--worktree");

    const prompt = args.at(-1)!;
    expect(prompt).toContain("Use option A");
    expect(prompt).toContain("Which approach?");
    expect(prompt).toContain("dec-1");

    expect(opts?.env?.JARVIS_PROJECT).toBe("proj-1");
    expect(opts?.env?.JARVIS_FEATURE_ID).toBe("TCG-200");
    expect(opts?.env?.JARVIS_EXECUTION_ID).toBe("exec-1");
    expect(opts?.env?.JARVIS_CALLBACK_TOKEN).toBe("tok-secret");

    const events = await collectEvents(run.events);
    expect(events.at(-1)?.type).toBe("execution_completed");
  });

  it("emits execution_failed when process exits non-zero without result event", async () => {
    const exec = vi.fn<CursorExec>().mockResolvedValue({
      stdout: "chat-x\n",
      stderr: "",
    });
    const spawn = vi.fn<CursorSpawn>().mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: PassThrough;
        stderr: PassThrough;
      };
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      queueMicrotask(() => {
        child.stderr.write("fatal: agent crashed\n");
        child.stdout.end();
        child.stderr.end();
        queueMicrotask(() => {
          child.emit("close", 1, null);
        });
      });
      return child;
    });

    const adapter = createCursorAgentAdapter({ agentBin: "agent", exec, spawn });
    const run = await adapter.start(baseStartInput());
    const events = await collectEvents(run.events);
    expect(events.at(-1)).toMatchObject({
      type: "execution_failed",
      error: expect.stringMatching(/fatal: agent crashed|exit code 1/i),
    });
  });

  it("never imports persistence package", async () => {
    const srcRoot = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
    );
    const files = fs
      .readdirSync(srcRoot)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
    for (const file of files) {
      const text = fs.readFileSync(path.join(srcRoot, file), "utf8");
      expect(text).not.toMatch(/@jarvis\/persistence|packages\/persistence/);
    }
  });
});
