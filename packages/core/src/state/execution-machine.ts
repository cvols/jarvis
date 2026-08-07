import { ConflictError } from "../errors.js";
import type { ExecutionStatus } from "../types.js";

export type ExecutionEvent =
  | { type: "START" }
  | { type: "DECISION_REQUESTED" }
  | { type: "BLOCKED" }
  | { type: "DECISION_ANSWERED" }
  | { type: "RESUME_SUCCEEDED" }
  | { type: "EXECUTION_COMPLETED" }
  | { type: "EXECUTION_FAILED" }
  | { type: "EXECUTION_INTERRUPTED" };

const transitions: Record<
  ExecutionStatus,
  Partial<Record<ExecutionEvent["type"], ExecutionStatus>>
> = {
  created: {
    START: "running",
    // Orphaned created (e.g. crash before agent start) may be terminalized by reconcile
    EXECUTION_FAILED: "failed",
    EXECUTION_INTERRUPTED: "interrupted",
  },
  running: {
    DECISION_REQUESTED: "blocked_on_decision",
    BLOCKED: "blocked_on_decision",
    EXECUTION_COMPLETED: "completed",
    EXECUTION_FAILED: "failed",
    EXECUTION_INTERRUPTED: "interrupted",
  },
  blocked_on_decision: {
    DECISION_ANSWERED: "blocked_on_decision",
    RESUME_SUCCEEDED: "running",
  },
  completed: {},
  failed: {},
  interrupted: {},
};

export function transitionExecution(
  state: ExecutionStatus,
  event: ExecutionEvent,
): ExecutionStatus {
  const next = transitions[state][event.type];
  if (next === undefined) {
    throw new ConflictError(
      `Illegal execution transition: ${state} + ${event.type}`,
    );
  }
  return next;
}
