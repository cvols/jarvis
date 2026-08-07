import { randomBytes } from "node:crypto";
import {
  ConflictError,
  NotFoundError,
  StaleSpecError,
  ValidationError,
} from "../errors.js";
import type { AgentAdapter } from "../ports/agent.js";
import type { ClockPort } from "../ports/clock.js";
import type { GitPort } from "../ports/git.js";
import type { GitHubPort } from "../ports/github.js";
import type { IdPort } from "../ports/id.js";
import type { PersistencePort } from "../ports/persistence.js";
import type { ProjectWorkspacePort } from "../ports/workspace.js";
import { createForegroundRunner, type RunnerOutcome } from "../runner.js";
import { transitionExecution } from "../state/execution-machine.js";
import { transitionFeature } from "../state/feature-machine.js";
import type {
  AnsweredDecisionView,
  ExecutionRecord,
  FeatureRecord,
  RunnerIdentity,
} from "../types.js";
import { hashCallbackToken } from "./decisions.js";

export type OrchestratorDeps = {
  persistence: PersistencePort;
  workspace: ProjectWorkspacePort;
  agent: AgentAdapter;
  git: GitPort;
  github: GitHubPort;
  clock: ClockPort;
  ids: IdPort;
  worktreeRoot: string;
  baseBranch?: string;
  getPid?: () => number;
};

export type StartFeatureExecutionInput = {
  projectId: string;
  featureId: string;
};

export type ResumeFeatureExecutionInput = {
  projectId: string;
  featureId: string;
};

export type CompleteFeatureInput = {
  projectId: string;
  featureId: string;
};

export type LifecycleResult = {
  feature: FeatureRecord;
  execution: ExecutionRecord;
};

const DRAFT_PR_BODY = [
  "## Jarvis draft PR",
  "",
  "Human-merge-only. Jarvis will not merge this branch to the base branch.",
  "",
].join("\n");

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug.length > 0 ? slug : "feature";
}

export function deriveFeatureBranchName(
  featureId: string,
  title: string,
): string {
  return `feature/${featureId}-${slugifyTitle(title)}`;
}

export function deriveWorktreePath(
  worktreeRoot: string,
  projectId: string,
  featureId: string,
): string {
  return `${worktreeRoot.replace(/\/$/, "")}/${projectId}/${featureId}`;
}

function clearRunnerPatch(): {
  runnerPid: null;
  runnerStartedAtMs: null;
  runnerFingerprint: null;
} {
  return {
    runnerPid: null,
    runnerStartedAtMs: null,
    runnerFingerprint: null,
  };
}

function runnerPatch(identity: RunnerIdentity): {
  runnerPid: number;
  runnerStartedAtMs: number;
  runnerFingerprint: string;
} {
  return {
    runnerPid: identity.pid,
    runnerStartedAtMs: identity.startedAtMs,
    runnerFingerprint: identity.fingerprint,
  };
}

function newCallbackToken(): string {
  return randomBytes(24).toString("hex");
}

async function applyRunnerOutcome(
  deps: OrchestratorDeps,
  feature: FeatureRecord,
  execution: ExecutionRecord,
  outcome: RunnerOutcome,
): Promise<LifecycleResult> {
  const pending = await deps.persistence.decisions.getPendingByFeature(
    feature.projectId,
    feature.id,
  );

  // Authoritative ask path may already have moved to blocked; preserve it.
  const currentFeature = await deps.persistence.features.getById(
    feature.projectId,
    feature.id,
  );
  const currentExecution = await deps.persistence.executions.getById(
    execution.id,
  );
  if (!currentFeature || !currentExecution) {
    throw new NotFoundError("Feature or execution disappeared during run");
  }

  if (
    currentFeature.status === "needs_decision" ||
    currentExecution.status === "blocked_on_decision" ||
    pending
  ) {
    const endedAtMs = deps.clock.nowMs();
    const updatedExecution = await deps.persistence.executions.update(
      execution.id,
      {
        ...clearRunnerPatch(),
        // Keep blocked status; record soft exit note if still somehow running
        ...(currentExecution.status === "running"
          ? {
              status: transitionExecution(currentExecution.status, {
                type: "BLOCKED",
              }),
            }
          : {}),
        endedAtMs: currentExecution.status === "blocked_on_decision"
          ? currentExecution.endedAtMs
          : endedAtMs,
        exitSummary:
          currentExecution.exitSummary ??
          "blocked_on_decision after agent exit",
      },
    );
    const updatedFeature =
      currentFeature.status === "needs_decision"
        ? currentFeature
        : await deps.persistence.features.update(
            feature.projectId,
            feature.id,
            {
              status: transitionFeature(currentFeature.status, {
                type: "DECISION_REQUESTED",
              }),
            },
          );
    return { feature: updatedFeature, execution: updatedExecution };
  }

  const endedAtMs = deps.clock.nowMs();

  if (outcome.kind === "completed") {
    const updatedExecution = await deps.persistence.executions.update(
      execution.id,
      {
        status: transitionExecution(currentExecution.status, {
          type: "EXECUTION_COMPLETED",
        }),
        endedAtMs,
        exitSummary: outcome.summary ?? "completed",
        callbackTokenHash: null,
        ...clearRunnerPatch(),
      },
    );
    const updatedFeature = await deps.persistence.features.update(
      feature.projectId,
      feature.id,
      {
        status: transitionFeature(currentFeature.status, {
          type: "EXECUTION_COMPLETED",
        }),
      },
    );
    await deps.persistence.events.append({
      projectId: feature.projectId,
      featureId: feature.id,
      executionId: execution.id,
      type: "execution_completed",
      payloadJson: JSON.stringify({ summary: outcome.summary ?? null }),
      createdAtMs: endedAtMs,
    });
    return { feature: updatedFeature, execution: updatedExecution };
  }

  if (outcome.kind === "failed") {
    const updatedExecution = await deps.persistence.executions.update(
      execution.id,
      {
        status: transitionExecution(currentExecution.status, {
          type: "EXECUTION_FAILED",
        }),
        endedAtMs,
        exitSummary: outcome.error,
        callbackTokenHash: null,
        ...clearRunnerPatch(),
      },
    );
    const updatedFeature = await deps.persistence.features.update(
      feature.projectId,
      feature.id,
      {
        status: transitionFeature(currentFeature.status, {
          type: "EXECUTION_FAILED",
        }),
      },
    );
    await deps.persistence.events.append({
      projectId: feature.projectId,
      featureId: feature.id,
      executionId: execution.id,
      type: "execution_failed",
      payloadJson: JSON.stringify({ error: outcome.error }),
      createdAtMs: endedAtMs,
    });
    return { feature: updatedFeature, execution: updatedExecution };
  }

  if (outcome.kind === "interrupted") {
    const updatedExecution = await deps.persistence.executions.update(
      execution.id,
      {
        status: transitionExecution(currentExecution.status, {
          type: "EXECUTION_INTERRUPTED",
        }),
        endedAtMs,
        exitSummary: outcome.reason,
        callbackTokenHash: null,
        ...clearRunnerPatch(),
      },
    );
    const updatedFeature = await deps.persistence.features.update(
      feature.projectId,
      feature.id,
      {
        status: transitionFeature(currentFeature.status, {
          type: "EXECUTION_INTERRUPTED",
        }),
      },
    );
    await deps.persistence.events.append({
      projectId: feature.projectId,
      featureId: feature.id,
      executionId: execution.id,
      type: "execution_interrupted",
      payloadJson: JSON.stringify({ reason: outcome.reason }),
      createdAtMs: endedAtMs,
    });
    return { feature: updatedFeature, execution: updatedExecution };
  }

  // exited without terminal event and without pending decision → fail safe
  const updatedExecution = await deps.persistence.executions.update(
    execution.id,
    {
      status: transitionExecution(currentExecution.status, {
        type: "EXECUTION_FAILED",
      }),
      endedAtMs,
      exitSummary: "agent exited without terminal event",
      callbackTokenHash: null,
      ...clearRunnerPatch(),
    },
  );
  const updatedFeature = await deps.persistence.features.update(
    feature.projectId,
    feature.id,
    {
      status: transitionFeature(currentFeature.status, {
        type: "EXECUTION_FAILED",
      }),
    },
  );
  return { feature: updatedFeature, execution: updatedExecution };
}

export async function startFeatureExecution(
  deps: OrchestratorDeps,
  input: StartFeatureExecutionInput,
): Promise<LifecycleResult> {
  const { persistence, workspace, agent, git, github, clock } = deps;
  const baseBranch = deps.baseBranch ?? "main";

  const project = await persistence.projects.getById(input.projectId);
  if (!project) {
    throw new NotFoundError(`Project not found: ${input.projectId}`);
  }

  let feature = await persistence.features.getById(
    input.projectId,
    input.featureId,
  );

  // Bootstrap operational row from approved workspace when SQLite is empty.
  // Upsert only on miss - never clobber an existing feature status.
  if (!feature) {
    const approved = await workspace.loadApprovedSpecification({
      workspacePath: project.workspacePath,
      featureId: input.featureId,
    });
    if (approved.productStatus !== "approved") {
      throw new ValidationError(
        `Feature ${input.featureId} specification is not approved`,
      );
    }
    feature = await persistence.features.upsert({
      id: input.featureId,
      projectId: input.projectId,
      status: "ready",
      observedSpecVersion: approved.specVersion,
    });
  }

  const existing = await persistence.executions.getNonTerminalByFeature(
    input.projectId,
    input.featureId,
  );
  if (existing) {
    throw new ConflictError(
      `Feature ${input.projectId}/${input.featureId} already has a non-terminal execution (${existing.id})`,
    );
  }

  // Validate transition before side effects
  transitionFeature(feature.status, { type: "START" });

  const spec = await workspace.loadApprovedSpecification({
    workspacePath: project.workspacePath,
    featureId: input.featureId,
  });
  if (spec.productStatus !== "approved") {
    throw new ValidationError(
      `Feature ${input.featureId} specification is not approved`,
    );
  }

  const branchName =
    feature.branchName ?? deriveFeatureBranchName(input.featureId, spec.title);
  const worktreePath =
    feature.worktreePath ??
    deriveWorktreePath(deps.worktreeRoot, input.projectId, input.featureId);

  const { baseSha } = await git.refreshBaseBranch({
    repoPath: project.repoPath,
    baseBranch,
  });
  await git.ensureFeatureBranch({
    repoPath: project.repoPath,
    branchName,
    baseBranch,
    baseSha,
    projectId: input.projectId,
    featureId: input.featureId,
  });
  await git.ensureWorktree({
    repoPath: project.repoPath,
    branchName,
    worktreePath,
  });
  const upstream = await git.ensureUpstream({
    repoPath: project.repoPath,
    branchName,
  });

  let githubPrNumber = feature.githubPrNumber;
  let githubPrUrl = feature.githubPrUrl;
  if (upstream.status === "ok") {
    const pr = await github.ensureDraftFeaturePr({
      repoPath: project.repoPath,
      branchName,
      baseBranch,
      title: spec.title,
      body: DRAFT_PR_BODY,
    });
    if (pr.status === "created" || pr.status === "exists") {
      githubPrNumber = pr.number;
      githubPrUrl = pr.url;
    }
  }

  const startedAtMs = clock.nowMs();
  const callbackToken = newCallbackToken();
  const callbackTokenHash = hashCallbackToken(callbackToken);

  const execution = await persistence.executions.create({
    projectId: input.projectId,
    featureId: input.featureId,
    specVersion: spec.specVersion,
    status: "created",
    agent: project.defaultAgent,
    model: project.defaultModel,
    adapterKind: agent.kind,
    worktreePath,
    baseBranch,
    baseSha,
    callbackTokenHash,
    startedAtMs,
  });

  await persistence.features.update(input.projectId, input.featureId, {
    observedSpecVersion: spec.specVersion,
    branchName,
    worktreePath,
    githubPrNumber,
    githubPrUrl,
  });

  let agentRun;
  try {
    agentRun = await agent.start({
      executionId: execution.id,
      workspacePath: worktreePath,
      spec,
      agent: project.defaultAgent,
      model: project.defaultModel,
      callbackContext: {
        projectId: input.projectId,
        featureId: input.featureId,
        executionId: execution.id,
        token: callbackToken,
      },
    });
  } catch (error) {
    const endedAtMs = clock.nowMs();
    await persistence.executions.update(execution.id, {
      status: "failed",
      endedAtMs,
      exitSummary:
        error instanceof Error ? error.message : "agent start failed",
      callbackTokenHash: null,
      ...clearRunnerPatch(),
    });
    throw error;
  }

  // Transition to running only after AgentRun is established
  await persistence.features.update(input.projectId, input.featureId, {
    status: transitionFeature(feature.status, { type: "START" }),
  });
  await persistence.executions.update(execution.id, {
    status: transitionExecution(execution.status, { type: "START" }),
    adapterSessionRef: agentRun.sessionRef,
    adapterKind: agent.kind,
    worktreePath,
    callbackTokenHash,
  });

  const runningFeature = await persistence.features.getById(
    input.projectId,
    input.featureId,
  );
  const runningExecution = await persistence.executions.getById(execution.id);
  if (!runningFeature || !runningExecution) {
    throw new NotFoundError("Feature or execution missing after start");
  }

  await persistence.events.append({
    projectId: input.projectId,
    featureId: input.featureId,
    executionId: execution.id,
    type: "execution_started",
    payloadJson: JSON.stringify({ sessionRef: agentRun.sessionRef }),
    createdAtMs: startedAtMs,
  });

  const runner = createForegroundRunner({
    clock,
    getPid: deps.getPid,
    executionId: execution.id,
  });

  const outcome = await runner.run(agentRun, async (identity) => {
    await persistence.executions.update(execution.id, runnerPatch(identity));
  });

  return applyRunnerOutcome(deps, runningFeature, runningExecution, outcome);
}

export async function resumeFeatureExecution(
  deps: OrchestratorDeps,
  input: ResumeFeatureExecutionInput,
): Promise<LifecycleResult> {
  const { persistence, workspace, agent, clock } = deps;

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

  if (feature.status !== "needs_decision") {
    throw new ConflictError(
      `Feature ${input.projectId}/${input.featureId} is not waiting for resume (status=${feature.status})`,
    );
  }

  const execution = await persistence.executions.getNonTerminalByFeature(
    input.projectId,
    input.featureId,
  );
  if (!execution || execution.status !== "blocked_on_decision") {
    throw new ConflictError(
      `No blocked execution to resume for ${input.projectId}/${input.featureId}`,
    );
  }

  if (!execution.adapterSessionRef) {
    throw new ConflictError(
      `Execution ${execution.id} has no adapter session to resume`,
    );
  }

  const decisions = await persistence.decisions.listByFeature(
    input.projectId,
    input.featureId,
  );
  const answered = [...decisions]
    .filter((d) => d.status === "answered" && d.executionId === execution.id)
    .sort((a, b) => (b.answeredAtMs ?? 0) - (a.answeredAtMs ?? 0))[0];

  if (!answered || answered.answer === null || answered.answeredAtMs === null) {
    throw new ConflictError(
      `No answered decision to resume for ${input.projectId}/${input.featureId}`,
    );
  }

  const pending = await persistence.decisions.getPendingByFeature(
    input.projectId,
    input.featureId,
  );
  if (pending) {
    throw new ConflictError(
      `Cannot resume while a pending decision exists (${pending.id})`,
    );
  }

  const spec = await workspace.loadApprovedSpecification({
    workspacePath: project.workspacePath,
    featureId: input.featureId,
  });

  if (spec.specVersion !== execution.specVersion) {
    throw new StaleSpecError(
      `Workspace specVersion ${spec.specVersion} does not match pinned execution specVersion ${execution.specVersion}; start a new execution`,
    );
  }

  const worktreePath = execution.worktreePath ?? feature.worktreePath;
  if (!worktreePath) {
    throw new ConflictError(
      `Execution ${execution.id} has no worktree path for resume`,
    );
  }

  const answerView: AnsweredDecisionView = {
    decisionId: answered.id,
    answer: answered.answer,
    answeredAtMs: answered.answeredAtMs,
    question: answered.question,
    type: answered.type,
  };

  const callbackToken = newCallbackToken();
  const callbackTokenHash = hashCallbackToken(callbackToken);

  // Launch adapter while still blocked; claim running only after AgentRun exists
  let agentRun;
  try {
    agentRun = await agent.resume({
      executionId: execution.id,
      sessionRef: execution.adapterSessionRef,
      workspacePath: worktreePath,
      spec,
      answer: answerView,
      callbackContext: {
        projectId: input.projectId,
        featureId: input.featureId,
        executionId: execution.id,
        token: callbackToken,
      },
    });
  } catch (error) {
    // Remain blocked_on_decision / needs_decision - never claimed running
    throw error;
  }

  await persistence.features.update(input.projectId, input.featureId, {
    status: transitionFeature(feature.status, { type: "RESUME_SUCCEEDED" }),
  });
  await persistence.executions.update(execution.id, {
    status: transitionExecution(execution.status, {
      type: "RESUME_SUCCEEDED",
    }),
    adapterSessionRef: agentRun.sessionRef,
    adapterKind: agent.kind,
    worktreePath,
    callbackTokenHash,
    startedAtMs: clock.nowMs(),
    endedAtMs: null,
    exitSummary: null,
  });

  const runningFeature = await persistence.features.getById(
    input.projectId,
    input.featureId,
  );
  const runningExecution = await persistence.executions.getById(execution.id);
  if (!runningFeature || !runningExecution) {
    throw new NotFoundError("Feature or execution missing after resume");
  }

  await persistence.events.append({
    projectId: input.projectId,
    featureId: input.featureId,
    executionId: execution.id,
    type: "execution_resumed",
    payloadJson: JSON.stringify({
      sessionRef: agentRun.sessionRef,
      decisionId: answered.id,
    }),
    createdAtMs: clock.nowMs(),
  });

  const runner = createForegroundRunner({
    clock,
    getPid: deps.getPid,
    executionId: execution.id,
  });

  const outcome = await runner.run(agentRun, async (identity) => {
    await persistence.executions.update(execution.id, runnerPatch(identity));
  });

  return applyRunnerOutcome(deps, runningFeature, runningExecution, outcome);
}

export async function completeFeature(
  deps: OrchestratorDeps,
  input: CompleteFeatureInput,
): Promise<{ feature: FeatureRecord }> {
  const feature = await deps.persistence.features.getById(
    input.projectId,
    input.featureId,
  );
  if (!feature) {
    throw new NotFoundError(
      `Feature not found: ${input.projectId}/${input.featureId}`,
    );
  }

  const next = transitionFeature(feature.status, { type: "COMPLETE" });
  const updated = await deps.persistence.features.update(
    input.projectId,
    input.featureId,
    { status: next },
  );

  await deps.persistence.events.append({
    projectId: input.projectId,
    featureId: input.featureId,
    type: "feature_completed",
    payloadJson: JSON.stringify({}),
    createdAtMs: deps.clock.nowMs(),
  });

  return { feature: updated };
}
