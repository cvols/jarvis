import { ConflictError } from "../errors.js";
import type { FeatureStatus } from "../types.js";

export type FeatureEvent =
  | { type: "START" }
  | { type: "DECISION_REQUESTED" }
  | { type: "DECISION_ANSWERED" }
  | { type: "RESUME_SUCCEEDED" }
  | { type: "EXECUTION_COMPLETED" }
  | { type: "EXECUTION_FAILED" }
  | { type: "EXECUTION_INTERRUPTED" }
  | { type: "COMPLETE" };

const transitions: Record<
  FeatureStatus,
  Partial<Record<FeatureEvent["type"], FeatureStatus>>
> = {
  ready: { START: "running" },
  running: {
    DECISION_REQUESTED: "needs_decision",
    EXECUTION_COMPLETED: "awaiting_human_review",
    EXECUTION_FAILED: "failed",
    EXECUTION_INTERRUPTED: "interrupted",
  },
  needs_decision: {
    DECISION_ANSWERED: "needs_decision",
    RESUME_SUCCEEDED: "running",
  },
  awaiting_human_review: {
    START: "running",
    COMPLETE: "complete",
  },
  complete: {},
  failed: { START: "running" },
  interrupted: { START: "running" },
};

export function transitionFeature(
  state: FeatureStatus,
  event: FeatureEvent,
): FeatureStatus {
  const next = transitions[state][event.type];
  if (next === undefined) {
    throw new ConflictError(
      `Illegal feature transition: ${state} + ${event.type}`,
    );
  }
  return next;
}
