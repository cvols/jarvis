import { createHash } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../errors.js";
import type {
  ClockPort,
  DecisionRecord,
  EventRecord,
  ExecutionRecord,
  FeatureRecord,
  IdPort,
  PersistencePort,
  ProjectRecord,
  ProjectWorkspacePort,
  WriteFeatureDecisionInput,
  WriteFeatureDecisionResult,
} from "../index.js";
import { answerDecision, requestDecision } from "./decisions.js";

function sha256(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function createMemoryPersistence(seed: {
  project: ProjectRecord;
  feature: FeatureRecord;
  execution: ExecutionRecord;
  decisions?: DecisionRecord[];
}): PersistencePort & {
  _decisions: DecisionRecord[];
  _events: EventRecord[];
  _features: Map<string, FeatureRecord>;
  _executions: Map<string, ExecutionRecord>;
} {
  const projects = new Map([[seed.project.id, seed.project]]);
  const features = new Map([
    [`${seed.feature.projectId}/${seed.feature.id}`, { ...seed.feature }],
  ]);
  const executions = new Map([[seed.execution.id, { ...seed.execution }]]);
  const decisions: DecisionRecord[] = (seed.decisions ?? []).map((d) => ({
    ...d,
  }));
  const events: EventRecord[] = [];
  let eventSeq = 0;

  const api: PersistencePort & {
    _decisions: DecisionRecord[];
    _events: EventRecord[];
    _features: Map<string, FeatureRecord>;
    _executions: Map<string, ExecutionRecord>;
  } = {
    _decisions: decisions,
    _events: events,
    _features: features,
    _executions: executions,
    projects: {
      async upsert() {
        throw new Error("not implemented");
      },
      async getById(id) {
        return projects.get(id) ?? null;
      },
      async list() {
        return [...projects.values()];
      },
    },
    features: {
      async upsert() {
        throw new Error("not implemented");
      },
      async getById(projectId, featureId) {
        return features.get(`${projectId}/${featureId}`) ?? null;
      },
      async listByProject(projectId) {
        return [...features.values()].filter((f) => f.projectId === projectId);
      },
      async update(projectId, featureId, patch) {
        const key = `${projectId}/${featureId}`;
        const existing = features.get(key);
        if (!existing) throw new NotFoundError("feature missing");
        const updated = {
          ...existing,
          ...patch,
          updatedAtMs: existing.updatedAtMs + 1,
        };
        features.set(key, updated);
        return updated;
      },
    },
    executions: {
      async create() {
        throw new Error("not implemented");
      },
      async getById(id) {
        return executions.get(id) ?? null;
      },
      async getNonTerminalByFeature() {
        return null;
      },
      async listByFeature() {
        return [];
      },
      async update(id, patch) {
        const existing = executions.get(id);
        if (!existing) throw new NotFoundError("execution missing");
        const updated = {
          ...existing,
          ...patch,
          updatedAtMs: existing.updatedAtMs + 1,
        };
        executions.set(id, updated);
        return updated;
      },
    },
    decisions: {
      async create(input) {
        const pending = decisions.find(
          (d) =>
            d.projectId === input.projectId &&
            d.featureId === input.featureId &&
            d.status === "pending",
        );
        if (pending && input.status === "pending") {
          throw new ConflictError(
            `Feature ${input.projectId}/${input.featureId} already has a pending decision`,
          );
        }
        const now = 1_700_000_000_000;
        const record: DecisionRecord = {
          id: input.id ?? `dec_${decisions.length + 1}`,
          projectId: input.projectId,
          featureId: input.featureId,
          executionId: input.executionId,
          specVersion: input.specVersion,
          status: input.status,
          type: input.type,
          question: input.question,
          why: input.why ?? null,
          optionsJson: input.optionsJson ?? null,
          recommendation: input.recommendation ?? null,
          repoContext: input.repoContext ?? null,
          answer: null,
          answeredAtMs: null,
          workspacePath: null,
          scope: input.scope ?? "feature",
          createdAtMs: now,
          updatedAtMs: now,
        };
        decisions.push(record);
        return record;
      },
      async getById(id) {
        return decisions.find((d) => d.id === id) ?? null;
      },
      async getPendingByFeature(projectId, featureId) {
        return (
          decisions.find(
            (d) =>
              d.projectId === projectId &&
              d.featureId === featureId &&
              d.status === "pending",
          ) ?? null
        );
      },
      async listByFeature(projectId, featureId) {
        return decisions.filter(
          (d) => d.projectId === projectId && d.featureId === featureId,
        );
      },
      async markAnswered(id, patch) {
        const idx = decisions.findIndex((d) => d.id === id);
        if (idx < 0) throw new NotFoundError(`Decision not found: ${id}`);
        const existing = decisions[idx]!;
        if (existing.status !== "pending") {
          throw new ConflictError(`Decision ${id} is not pending`);
        }
        const updated: DecisionRecord = {
          ...existing,
          status: "answered",
          answer: patch.answer,
          answeredAtMs: patch.answeredAtMs,
          workspacePath: patch.workspacePath,
          updatedAtMs: existing.updatedAtMs + 1,
        };
        decisions[idx] = updated;
        return updated;
      },
    },
    events: {
      async append(input) {
        const record: EventRecord = {
          id: input.id ?? `evt_${++eventSeq}`,
          projectId: input.projectId,
          featureId: input.featureId ?? null,
          executionId: input.executionId ?? null,
          type: input.type,
          payloadJson: input.payloadJson,
          createdAtMs: input.createdAtMs ?? 1_700_000_000_000,
        };
        events.push(record);
        return record;
      },
      async listByFeature(projectId, featureId) {
        return events.filter(
          (e) => e.projectId === projectId && e.featureId === featureId,
        );
      },
      async listByExecution(executionId) {
        return events.filter((e) => e.executionId === executionId);
      },
    },
  };

  return api;
}

function createWorkspaceFake(opts?: {
  failWrite?: boolean;
}): ProjectWorkspacePort & {
  writes: WriteFeatureDecisionInput[];
} {
  const writes: WriteFeatureDecisionInput[] = [];
  return {
    writes,
    async loadApprovedSpecification() {
      throw new Error("not used");
    },
    async writeFeatureDecision(
      input: WriteFeatureDecisionInput,
    ): Promise<WriteFeatureDecisionResult> {
      if (opts?.failWrite) {
        throw new Error("durable write failed");
      }
      writes.push(input);
      return {
        relativePath: `features/${input.featureId}/decisions/${input.decisionId}.md`,
      };
    },
  };
}

const TOKEN = "callback-secret-token";
const TOKEN_HASH = sha256(TOKEN);

function seedWorld(overrides?: {
  featureStatus?: FeatureRecord["status"];
  executionStatus?: ExecutionRecord["status"];
  callbackTokenHash?: string | null;
}) {
  const project: ProjectRecord = {
    id: "reliq",
    name: "Reliq",
    workspacePath: "/ws/reliq",
    repoPath: "/repos/reliq",
    defaultAgent: "cursor",
    defaultModel: "auto",
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const feature: FeatureRecord = {
    id: "TCG-200",
    projectId: "reliq",
    status: overrides?.featureStatus ?? "running",
    observedSpecVersion: 3,
    branchName: "feature/TCG-200",
    worktreePath: "/wt/TCG-200",
    githubPrNumber: null,
    githubPrUrl: null,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const execution: ExecutionRecord = {
    id: "exec_1",
    projectId: "reliq",
    featureId: "TCG-200",
    specVersion: 3,
    status: overrides?.executionStatus ?? "running",
    agent: "cursor",
    model: "auto",
    adapterSessionRef: "sess_1",
    adapterKind: "cursor",
    worktreePath: "/wt/TCG-200",
    baseBranch: null,
    baseSha: null,
    callbackTokenHash:
      overrides?.callbackTokenHash === undefined
        ? TOKEN_HASH
        : overrides.callbackTokenHash,
    runnerPid: 42,
    runnerStartedAtMs: 100,
    runnerFingerprint: "fp",
    startedAtMs: 100,
    endedAtMs: null,
    exitSummary: null,
    createdAtMs: 1,
    updatedAtMs: 1,
  };

  const persistence = createMemoryPersistence({ project, feature, execution });
  const workspace = createWorkspaceFake();
  const clock: ClockPort = { nowMs: () => 1_700_000_100_000 };
  const ids: IdPort = { createId: () => "dec_fixed_1" };
  const deps = { persistence, workspace, clock, ids };

  return { persistence, workspace, clock, ids, deps };
}

describe("requestDecision", () => {
  it("creates pending decision, blocks feature/execution, invalidates token", async () => {
    const { deps, persistence } = seedWorld();

    const result = await requestDecision(deps, {
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: "exec_1",
      token: TOKEN,
      type: "product",
      question: "Max inventory slots?",
      why: "Balance",
      options: ["20", "40"],
      recommendation: "40",
      repoContext: "inventory.ts",
    });

    expect(result.decision.status).toBe("pending");
    expect(result.decision.question).toBe("Max inventory slots?");
    expect(result.decision.optionsJson).toBe(JSON.stringify(["20", "40"]));

    const feature = await persistence.features.getById("reliq", "TCG-200");
    const execution = await persistence.executions.getById("exec_1");
    expect(feature?.status).toBe("needs_decision");
    expect(execution?.status).toBe("blocked_on_decision");
    expect(execution?.callbackTokenHash).toBeNull();

    const events = await persistence.events.listByFeature("reliq", "TCG-200");
    expect(events.some((e) => e.type === "decision_requested")).toBe(true);
  });

  it("rejects wrong callback token", async () => {
    const { deps } = seedWorld();

    await expect(
      requestDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        executionId: "exec_1",
        token: "wrong-token",
        type: "product",
        question: "?",
      }),
    ).rejects.toThrow(AuthError);
  });

  it("rejects context mismatch", async () => {
    const { deps } = seedWorld();

    await expect(
      requestDecision(deps, {
        projectId: "other",
        featureId: "TCG-200",
        executionId: "exec_1",
        token: TOKEN,
        type: "product",
        question: "?",
      }),
    ).rejects.toThrow(AuthError);
  });

  it("rejects when execution is not running", async () => {
    const { deps } = seedWorld({ executionStatus: "blocked_on_decision" });

    await expect(
      requestDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        executionId: "exec_1",
        token: TOKEN,
        type: "product",
        question: "?",
      }),
    ).rejects.toThrow(AuthError);
  });

  it("rejects when a pending decision already exists", async () => {
    const { deps, persistence } = seedWorld();
    await persistence.decisions.create({
      id: "dec_existing",
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: "exec_1",
      specVersion: 3,
      status: "pending",
      type: "product",
      question: "already pending",
    });

    await expect(
      requestDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        executionId: "exec_1",
        token: TOKEN,
        type: "product",
        question: "second ask",
      }),
    ).rejects.toThrow(ConflictError);

    const feature = await persistence.features.getById("reliq", "TCG-200");
    expect(feature?.status).toBe("running");
  });

  it("rejects missing execution", async () => {
    const { deps } = seedWorld();

    await expect(
      requestDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        executionId: "missing",
        token: TOKEN,
        type: "product",
        question: "?",
      }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("answerDecision", () => {
  async function seedPending() {
    const world = seedWorld();
    const requested = await requestDecision(world.deps, {
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: "exec_1",
      token: TOKEN,
      type: "product",
      question: "Max inventory slots?",
      why: "Balance",
      options: ["20", "40"],
      recommendation: "40",
    });
    return { ...world, decision: requested.decision };
  }

  it("writes durable file then marks answered; states stay blocked", async () => {
    const { deps, persistence, workspace, decision } = await seedPending();

    const result = await answerDecision(deps, {
      projectId: "reliq",
      featureId: "TCG-200",
      answer: "40",
    });

    expect(result.decision.status).toBe("answered");
    expect(result.decision.answer).toBe("40");
    expect(workspace.writes).toHaveLength(1);
    expect(workspace.writes[0]?.answer).toBe("40");
    expect(workspace.writes[0]?.decisionId).toBe(decision.id);

    const feature = await persistence.features.getById("reliq", "TCG-200");
    const execution = await persistence.executions.getById("exec_1");
    expect(feature?.status).toBe("needs_decision");
    expect(execution?.status).toBe("blocked_on_decision");

    const events = await persistence.events.listByFeature("reliq", "TCG-200");
    expect(events.some((e) => e.type === "decision_answered")).toBe(true);
  });

  it("does not mark answered when durable write fails", async () => {
    const world = seedWorld();
    const requested = await requestDecision(world.deps, {
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: "exec_1",
      token: TOKEN,
      type: "product",
      question: "Max inventory slots?",
    });

    const failingWorkspace = createWorkspaceFake({ failWrite: true });
    const markSpy = vi.spyOn(world.persistence.decisions, "markAnswered");

    await expect(
      answerDecision(
        { ...world.deps, workspace: failingWorkspace },
        {
          projectId: "reliq",
          featureId: "TCG-200",
          decisionId: requested.decision.id,
          answer: "40",
        },
      ),
    ).rejects.toThrow(/durable write failed/);

    expect(markSpy).not.toHaveBeenCalled();
    const pending = await world.persistence.decisions.getPendingByFeature(
      "reliq",
      "TCG-200",
    );
    expect(pending?.status).toBe("pending");
    expect(pending?.answer).toBeNull();
  });

  it("rejects when no pending decision exists", async () => {
    const { deps } = seedWorld({
      featureStatus: "needs_decision",
      executionStatus: "blocked_on_decision",
    });

    await expect(
      answerDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        answer: "40",
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it("rejects empty answer", async () => {
    const { deps } = await seedPending();

    await expect(
      answerDecision(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
        answer: "   ",
      }),
    ).rejects.toThrow(ValidationError);
  });
});
