import { createHash } from "node:crypto";
import type { ClockPort } from "./ports/clock.js";
import type { AgentEvent, AgentRun, RunnerIdentity } from "./types.js";

export type RunnerOutcome =
  | { kind: "completed"; summary?: string }
  | { kind: "failed"; error: string }
  | { kind: "interrupted"; reason: string }
  | { kind: "exited" };

export type ForegroundRunnerDeps = {
  clock: ClockPort;
  /** Defaults to `process.pid` (foreground Jarvis process). */
  getPid?: () => number;
  executionId: string;
};

export type ForegroundRunner = {
  run(
    agentRun: AgentRun,
    onIdentity: (identity: RunnerIdentity) => Promise<void>,
  ): Promise<RunnerOutcome>;
};

export function fingerprintRunnerIdentity(
  pid: number,
  startedAtMs: number,
  executionId: string,
): string {
  return createHash("sha256")
    .update(`${pid}:${startedAtMs}:${executionId}`, "utf8")
    .digest("hex");
}

export function createForegroundRunner(
  deps: ForegroundRunnerDeps,
): ForegroundRunner {
  const getPid = deps.getPid ?? (() => process.pid);

  return {
    async run(agentRun, onIdentity) {
      const startedAtMs = deps.clock.nowMs();
      const pid = getPid();
      const identity: RunnerIdentity = {
        pid,
        startedAtMs,
        fingerprint: fingerprintRunnerIdentity(
          pid,
          startedAtMs,
          deps.executionId,
        ),
      };
      await onIdentity(identity);

      let lastTerminal: AgentEvent | null = null;

      for await (const event of agentRun.events) {
        if (
          event.type === "execution_completed" ||
          event.type === "execution_failed" ||
          event.type === "execution_interrupted"
        ) {
          lastTerminal = event;
        }
      }

      if (!lastTerminal) {
        return { kind: "exited" };
      }
      if (lastTerminal.type === "execution_completed") {
        return { kind: "completed", summary: lastTerminal.summary };
      }
      if (lastTerminal.type === "execution_failed") {
        return { kind: "failed", error: lastTerminal.error };
      }
      return { kind: "interrupted", reason: lastTerminal.reason };
    },
  };
}
