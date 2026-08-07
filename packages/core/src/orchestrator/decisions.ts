import { createHash } from "node:crypto";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../errors.js";
import type {
  ClockPort,
  IdPort,
  PersistencePort,
  ProjectWorkspacePort,
} from "../ports/index.js";
import { transitionExecution } from "../state/execution-machine.js";
import { transitionFeature } from "../state/feature-machine.js";
import type { DecisionRecord } from "../types.js";

export type DecisionDeps = {
  persistence: PersistencePort;
  workspace: ProjectWorkspacePort;
  clock: ClockPort;
  ids: IdPort;
};

export type RequestDecisionInput = {
  projectId: string;
  featureId: string;
  executionId: string;
  token: string;
  type: string;
  question: string;
  why?: string;
  options?: string[];
  recommendation?: string;
  repoContext?: string;
};

export type AnswerDecisionInput = {
  projectId: string;
  featureId: string;
  decisionId?: string;
  answer: string;
};

export type RequestDecisionResult = {
  decision: DecisionRecord;
};

export type AnswerDecisionResult = {
  decision: DecisionRecord;
};

export function hashCallbackToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function parseOptionsJson(optionsJson: string | null): string[] | undefined {
  if (!optionsJson) return undefined;
  try {
    const parsed: unknown = JSON.parse(optionsJson);
    if (
      Array.isArray(parsed) &&
      parsed.every((item): item is string => typeof item === "string")
    ) {
      return parsed;
    }
  } catch {
    // fall through
  }
  return undefined;
}

export async function requestDecision(
  deps: DecisionDeps,
  input: RequestDecisionInput,
): Promise<RequestDecisionResult> {
  const { persistence, clock, ids } = deps;

  const execution = await persistence.executions.getById(input.executionId);
  if (!execution) {
    throw new NotFoundError(`Execution not found: ${input.executionId}`);
  }

  if (
    execution.projectId !== input.projectId ||
    execution.featureId !== input.featureId
  ) {
    throw new AuthError("Callback context does not match execution");
  }

  if (execution.status !== "running") {
    throw new AuthError(
      `Execution ${input.executionId} is not running (status=${execution.status})`,
    );
  }

  const tokenHash = hashCallbackToken(input.token);
  if (
    !execution.callbackTokenHash ||
    execution.callbackTokenHash !== tokenHash
  ) {
    throw new AuthError("Invalid callback token");
  }

  const existingPending = await persistence.decisions.getPendingByFeature(
    input.projectId,
    input.featureId,
  );
  if (existingPending) {
    throw new ConflictError(
      `Feature ${input.projectId}/${input.featureId} already has a pending decision`,
    );
  }

  const feature = await persistence.features.getById(
    input.projectId,
    input.featureId,
  );
  if (!feature) {
    throw new NotFoundError(
      `Feature not found: ${input.projectId}/${input.featureId}`,
    );
  }

  const nextFeatureStatus = transitionFeature(feature.status, {
    type: "DECISION_REQUESTED",
  });
  const nextExecutionStatus = transitionExecution(execution.status, {
    type: "DECISION_REQUESTED",
  });

  // V0: multi-step writes are not one SQLite transaction (async PersistencePort).
  // Crash mid-flight can leave partial decision state; see design Known limitations.
  const decision = await persistence.decisions.create({
    id: ids.createId(),
    projectId: input.projectId,
    featureId: input.featureId,
    executionId: input.executionId,
    specVersion: execution.specVersion,
    status: "pending",
    type: input.type,
    question: input.question,
    why: input.why ?? null,
    optionsJson:
      input.options !== undefined ? JSON.stringify(input.options) : null,
    recommendation: input.recommendation ?? null,
    repoContext: input.repoContext ?? null,
    scope: "feature",
  });

  await persistence.features.update(input.projectId, input.featureId, {
    status: nextFeatureStatus,
  });
  await persistence.executions.update(input.executionId, {
    status: nextExecutionStatus,
    callbackTokenHash: null,
  });

  await persistence.events.append({
    projectId: input.projectId,
    featureId: input.featureId,
    executionId: input.executionId,
    type: "decision_requested",
    payloadJson: JSON.stringify({
      decisionId: decision.id,
      type: decision.type,
      question: decision.question,
    }),
    createdAtMs: clock.nowMs(),
  });

  return { decision };
}

export async function answerDecision(
  deps: DecisionDeps,
  input: AnswerDecisionInput,
): Promise<AnswerDecisionResult> {
  const { persistence, workspace, clock } = deps;

  const answer = input.answer.trim();
  if (!answer) {
    throw new ValidationError("Answer must not be empty");
  }

  let decision: DecisionRecord | null;
  if (input.decisionId) {
    decision = await persistence.decisions.getById(input.decisionId);
    if (!decision) {
      throw new NotFoundError(`Decision not found: ${input.decisionId}`);
    }
    if (
      decision.projectId !== input.projectId ||
      decision.featureId !== input.featureId
    ) {
      throw new NotFoundError(
        `Decision ${input.decisionId} not found for ${input.projectId}/${input.featureId}`,
      );
    }
    if (decision.status !== "pending") {
      throw new ConflictError(`Decision ${decision.id} is not pending`);
    }
  } else {
    decision = await persistence.decisions.getPendingByFeature(
      input.projectId,
      input.featureId,
    );
    if (!decision) {
      throw new NotFoundError(
        `No pending decision for ${input.projectId}/${input.featureId}`,
      );
    }
  }

  const project = await persistence.projects.getById(input.projectId);
  if (!project) {
    throw new NotFoundError(`Project not found: ${input.projectId}`);
  }

  const feature = await persistence.features.getById(
    input.projectId,
    input.featureId,
  );
  if (!feature) {
    throw new NotFoundError(
      `Feature not found: ${input.projectId}/${input.featureId}`,
    );
  }

  const execution = await persistence.executions.getById(decision.executionId);
  if (!execution) {
    throw new NotFoundError(`Execution not found: ${decision.executionId}`);
  }

  const nextFeatureStatus = transitionFeature(feature.status, {
    type: "DECISION_ANSWERED",
  });
  const nextExecutionStatus = transitionExecution(execution.status, {
    type: "DECISION_ANSWERED",
  });

  const answeredAtMs = clock.nowMs();
  const options = parseOptionsJson(decision.optionsJson);

  // Durable write FIRST - must succeed before SQLite markAnswered
  const durable = await workspace.writeFeatureDecision({
    workspacePath: project.workspacePath,
    featureId: input.featureId,
    decisionId: decision.id,
    type: decision.type,
    question: decision.question,
    answer,
    answeredAtMs,
    why: decision.why ?? undefined,
    options,
    recommendation: decision.recommendation ?? undefined,
    repoContext: decision.repoContext ?? undefined,
  });

  const answered = await persistence.decisions.markAnswered(decision.id, {
    answer,
    answeredAtMs,
    workspacePath: durable.relativePath,
  });

  await persistence.features.update(input.projectId, input.featureId, {
    status: nextFeatureStatus,
  });
  await persistence.executions.update(decision.executionId, {
    status: nextExecutionStatus,
  });

  await persistence.events.append({
    projectId: input.projectId,
    featureId: input.featureId,
    executionId: decision.executionId,
    type: "decision_answered",
    payloadJson: JSON.stringify({
      decisionId: answered.id,
      answer,
    }),
    createdAtMs: answeredAtMs,
  });

  return { decision: answered };
}
