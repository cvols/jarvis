import type { ClockPort } from "./ports/clock.js";
import type { PersistencePort } from "./ports/persistence.js";
import type { ProcessLivenessPort } from "./ports/process-liveness.js";
import { transitionExecution } from "./state/execution-machine.js";
import { transitionFeature } from "./state/feature-machine.js";
import type { ExecutionRecord, FeatureRecord, RunnerIdentity } from "./types.js";

export type ReconcileDeps = {
  persistence: PersistencePort;
  clock: ClockPort;
  liveness: ProcessLivenessPort;
};

export type ReconcileProjectResult = {
  projectId: string;
  interruptedExecutionIds: string[];
};

export type ReconcileAllResult = {
  projects: ReconcileProjectResult[];
};

function hasSufficientIdentity(
  execution: ExecutionRecord,
): execution is ExecutionRecord & {
  runnerPid: number;
  runnerStartedAtMs: number;
  runnerFingerprint: string;
} {
  return (
    execution.runnerPid !== null &&
    execution.runnerStartedAtMs !== null &&
    execution.runnerFingerprint !== null &&
    execution.runnerFingerprint.length > 0
  );
}

function toRunnerIdentity(execution: ExecutionRecord): RunnerIdentity {
  return {
    pid: execution.runnerPid!,
    startedAtMs: execution.runnerStartedAtMs!,
    fingerprint: execution.runnerFingerprint!,
  };
}

async function markInterrupted(
  deps: ReconcileDeps,
  feature: FeatureRecord,
  execution: ExecutionRecord,
  reason: string,
): Promise<void> {
  const nextExecution = transitionExecution(execution.status, {
    type: "EXECUTION_INTERRUPTED",
  });
  const endedAtMs = deps.clock.nowMs();

  await deps.persistence.executions.update(execution.id, {
    status: nextExecution,
    endedAtMs,
    exitSummary: reason,
    runnerPid: null,
    runnerStartedAtMs: null,
    runnerFingerprint: null,
    callbackTokenHash: null,
  });

  // Only interrupt feature when legal (e.g. running). Leave ready alone when
  // terminalizing an orphaned created execution so START remains available.
  if (feature.status === "running") {
    const nextFeature = transitionFeature(feature.status, {
      type: "EXECUTION_INTERRUPTED",
    });
    await deps.persistence.features.update(feature.projectId, feature.id, {
      status: nextFeature,
    });
  }

  await deps.persistence.events.append({
    projectId: feature.projectId,
    featureId: feature.id,
    executionId: execution.id,
    type: "execution_interrupted",
    payloadJson: JSON.stringify({ reason }),
    createdAtMs: endedAtMs,
  });
}

export async function reconcileProject(
  deps: ReconcileDeps,
  projectId: string,
): Promise<ReconcileProjectResult> {
  const features = await deps.persistence.features.listByProject(projectId);
  const interruptedExecutionIds: string[] = [];

  for (const feature of features) {
    const execution =
      await deps.persistence.executions.getNonTerminalByFeature(
        projectId,
        feature.id,
      );
    if (!execution) continue;

    // Preserve blocked / needs_decision (pending or answered-but-not-resumed)
    if (execution.status === "blocked_on_decision") {
      continue;
    }

    // Orphaned created blocks START forever unless terminalized
    if (execution.status === "created") {
      await markInterrupted(
        deps,
        feature,
        execution,
        "recovery_required: orphaned created execution",
      );
      interruptedExecutionIds.push(execution.id);
      continue;
    }

    if (execution.status !== "running") {
      continue;
    }

    if (!hasSufficientIdentity(execution)) {
      await markInterrupted(
        deps,
        feature,
        execution,
        "recovery_required: insufficient runner identity",
      );
      interruptedExecutionIds.push(execution.id);
      continue;
    }

    const liveness = await deps.liveness.check(toRunnerIdentity(execution));
    if (liveness.status === "alive") {
      continue;
    }

    const reason =
      liveness.status === "dead"
        ? "runner process dead"
        : `recovery_required: ${liveness.reason}`;

    // Re-load feature in case status changed (shouldn't for running)
    const currentFeature = await deps.persistence.features.getById(
      projectId,
      feature.id,
    );
    if (!currentFeature || currentFeature.status !== "running") {
      continue;
    }

    await markInterrupted(deps, currentFeature, execution, reason);
    interruptedExecutionIds.push(execution.id);
  }

  return { projectId, interruptedExecutionIds };
}

export async function reconcileAll(
  deps: ReconcileDeps,
): Promise<ReconcileAllResult> {
  const projects = await deps.persistence.projects.list();
  const results: ReconcileProjectResult[] = [];
  for (const project of projects) {
    results.push(await reconcileProject(deps, project.id));
  }
  return { projects: results };
}
