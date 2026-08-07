import { spawn as defaultSpawn, execFile as defaultExecFile } from "node:child_process";
import { promisify } from "node:util";
import type { Readable } from "node:stream";
import type {
  AgentAdapter,
  AgentEvent,
  AgentRun,
  AnsweredDecisionView,
  ApprovedSpecification,
  CallbackContext,
  ResumeExecutionInput,
  StartExecutionInput,
} from "@jarvis/core";
import { parseCursorStreamLine } from "./parse-events.js";

const execFileAsync = promisify(defaultExecFile);

export type CursorExecResult = {
  stdout: string;
  stderr: string;
};

export type CursorExec = (
  file: string,
  args: readonly string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  },
) => Promise<CursorExecResult>;

export type CursorSpawnedProcess = {
  stdout: Readable | null;
  stderr: Readable | null;
  on(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
};

export type CursorSpawn = (
  file: string,
  args: readonly string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  },
) => CursorSpawnedProcess;

export type CreateCursorAgentAdapterOptions = {
  /** Injectable one-shot runner (create-chat). Defaults to `execFile`. */
  exec?: CursorExec;
  /** Injectable long-running process spawner. Defaults to `spawn`. */
  spawn?: CursorSpawn;
  /** Path/name of the Cursor Agent CLI binary. Defaults to `agent`. */
  agentBin?: string;
  /** Optional absolute path exported as JARVIS_BIN for `jarvis ask`. */
  jarvisBin?: string;
};

function defaultExec(
  file: string,
  args: readonly string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<CursorExecResult> {
  return execFileAsync(file, [...args], {
    cwd: options?.cwd,
    env: options?.env,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).then((result) => ({
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }));
}

function defaultSpawnImpl(
  file: string,
  args: readonly string[],
  options?: { cwd?: string; env?: NodeJS.ProcessEnv },
): CursorSpawnedProcess {
  return defaultSpawn(file, [...args], {
    cwd: options?.cwd,
    env: options?.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function buildCallbackEnv(
  callbackContext: CallbackContext,
  jarvisBin: string | undefined,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    JARVIS_PROJECT: callbackContext.projectId,
    JARVIS_FEATURE_ID: callbackContext.featureId,
    JARVIS_EXECUTION_ID: callbackContext.executionId,
    JARVIS_CALLBACK_TOKEN: callbackContext.token,
  };
  if (jarvisBin) {
    env.JARVIS_BIN = jarvisBin;
    const pathParts = (env.PATH ?? "").split(":").filter(Boolean);
    const binDir = jarvisBin.includes("/")
      ? jarvisBin.slice(0, jarvisBin.lastIndexOf("/"))
      : undefined;
    if (binDir && !pathParts.includes(binDir)) {
      env.PATH = [binDir, ...pathParts].join(":");
    }
  }
  return env;
}

function buildStartPrompt(spec: ApprovedSpecification): string {
  return [
    `You are implementing feature ${spec.featureId}: ${spec.title}.`,
    `Spec version: ${spec.specVersion}.`,
    "",
    "Approved specification:",
    spec.body,
    "",
    "Work only in the provided workspace.",
    "When you need a human decision, run `jarvis ask` with the required flags.",
    "After a successful `jarvis ask`, stop immediately and do not decide yourself.",
  ].join("\n");
}

function buildResumePrompt(
  spec: ApprovedSpecification,
  answer: AnsweredDecisionView,
): string {
  return [
    `Resume feature ${spec.featureId}: ${spec.title} (spec version ${spec.specVersion}).`,
    "",
    "Authoritative answered decision:",
    `- decisionId: ${answer.decisionId}`,
    `- type: ${answer.type}`,
    `- question: ${answer.question}`,
    `- answer: ${answer.answer}`,
    `- answeredAtMs: ${answer.answeredAtMs}`,
    "",
    "Continue from this answer. Do not re-ask the same decision.",
    "When you need another human decision, run `jarvis ask`, then stop immediately after success.",
    "",
    "Approved specification:",
    spec.body,
  ].join("\n");
}

function buildPrintArgs(input: {
  sessionRef: string;
  workspacePath: string;
  model?: string;
  prompt: string;
}): string[] {
  const args = [
    "--print",
    "--resume",
    input.sessionRef,
    "--workspace",
    input.workspacePath,
  ];
  if (input.model) {
    args.push("--model", input.model);
  }
  args.push(
    "--output-format",
    "stream-json",
    "--trust",
    "--force",
    input.prompt,
  );
  return args;
}

async function readChatId(exec: CursorExec, agentBin: string): Promise<string> {
  const result = await exec(agentBin, ["create-chat"]);
  const chatId = result.stdout
    .trim()
    .split(/\r?\n/)
    .find((line) => line.trim());
  if (!chatId) {
    throw new Error(
      `Cursor create-chat returned empty chat id${
        result.stderr.trim() ? `: ${result.stderr.trim()}` : ""
      }`,
    );
  }
  return chatId.trim();
}

type ProcessExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
};

type WatchedProcess = {
  child: CursorSpawnedProcess;
  closed: Promise<ProcessExit>;
  getStderr: () => string;
};

function watchSpawnedProcess(child: CursorSpawnedProcess): WatchedProcess {
  let stderrText = "";
  if (child.stderr) {
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrText += chunk.toString();
    });
  }

  // Attach immediately so close cannot race past consumers.
  const closed = new Promise<ProcessExit>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal }));
  });

  return {
    child,
    closed,
    getStderr: () => stderrText,
  };
}

async function* streamChildEvents(
  watched: WatchedProcess,
): AsyncGenerator<AgentEvent> {
  const stdout = watched.child.stdout;
  if (!stdout) {
    yield {
      type: "execution_failed",
      error: "Cursor agent process has no stdout",
    };
    return;
  }

  let sawTerminal = false;
  let buffer = "";

  for await (const chunk of stdout) {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const events = parseCursorStreamLine(line);
      for (const event of events) {
        if (
          event.type === "execution_completed" ||
          event.type === "execution_failed" ||
          event.type === "execution_interrupted"
        ) {
          sawTerminal = true;
        }
        yield event;
      }
    }
  }

  if (buffer.trim()) {
    const events = parseCursorStreamLine(buffer);
    for (const event of events) {
      if (
        event.type === "execution_completed" ||
        event.type === "execution_failed" ||
        event.type === "execution_interrupted"
      ) {
        sawTerminal = true;
      }
      yield event;
    }
  }

  const { code, signal } = await watched.closed;
  if (!sawTerminal) {
    if (code === 0 && !signal) {
      yield {
        type: "execution_completed",
        summary: "Cursor agent exited successfully",
      };
      return;
    }
    const detail =
      watched.getStderr().trim() ||
      (signal ? `signal ${signal}` : `exit code ${code ?? "unknown"}`);
    yield {
      type: "execution_failed",
      error: detail,
    };
  }
}

export function createCursorAgentAdapter(
  options: CreateCursorAgentAdapterOptions = {},
): AgentAdapter {
  const agentBin = options.agentBin ?? "agent";
  const exec = options.exec ?? defaultExec;
  const spawnFn = options.spawn ?? defaultSpawnImpl;
  const jarvisBin = options.jarvisBin;

  return {
    kind: "cursor",

    async start(input: StartExecutionInput): Promise<AgentRun> {
      const sessionRef = await readChatId(exec, agentBin);
      const env = buildCallbackEnv(input.callbackContext, jarvisBin);
      const args = buildPrintArgs({
        sessionRef,
        workspacePath: input.workspacePath,
        model: input.model,
        prompt: buildStartPrompt(input.spec),
      });
      const watched = watchSpawnedProcess(
        spawnFn(agentBin, args, {
          cwd: input.workspacePath,
          env,
        }),
      );
      return {
        sessionRef,
        events: streamChildEvents(watched),
      };
    },

    async resume(input: ResumeExecutionInput): Promise<AgentRun> {
      const env = buildCallbackEnv(input.callbackContext, jarvisBin);
      const args = buildPrintArgs({
        sessionRef: input.sessionRef,
        workspacePath: input.workspacePath,
        prompt: buildResumePrompt(input.spec, input.answer),
      });
      const watched = watchSpawnedProcess(
        spawnFn(agentBin, args, {
          cwd: input.workspacePath,
          env,
        }),
      );
      return {
        sessionRef: input.sessionRef,
        events: streamChildEvents(watched),
      };
    },
  };
}
