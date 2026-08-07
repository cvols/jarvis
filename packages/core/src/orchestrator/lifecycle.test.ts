import { describe, it, expect, vi } from "vitest";
import {
  ConflictError,
  StaleSpecError,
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
  ProcessLivenessPort,
  ProjectRecord,
  ProjectWorkspacePort,
} from "../index.js";
import { answerDecision, requestDecision } from "./decisions.js";
import {
  completeFeature,
  resumeFeatureExecution,
  startFeatureExecution,
  type OrchestratorDeps,
} from "./lifecycle.js";
import { reconcileProject } from "../reconcile.js";
import { createFakeAgentAdapter } from "../testing/fake-agent.js";
import { createFakeGitPort } from "../testing/fake-git.js";
import { createFakeGitHubPort } from "../testing/fake-github.js";

function createMemoryPersistence(seed: {
  project: ProjectRecord;
  feature?: FeatureRecord;
  executions?: ExecutionRecord[];
  decisions?: DecisionRecord[];
}): PersistencePort & {
  _features: Map<string, FeatureRecord>;
  _executions: Map<string, ExecutionRecord>;
  _decisions: DecisionRecord[];
  _events: EventRecord[];
} {
  const projects = new Map([[seed.project.id, { ...seed.project }]]);
  const features = new Map<string, FeatureRecord>(
    seed.feature
      ? [[`${seed.feature.projectId}/${seed.feature.id}`, { ...seed.feature }]]
      : [],
  );
  const executions = new Map<string, ExecutionRecord>(
    (seed.executions ?? []).map((e) => [e.id, { ...e }]),
  );
  const decisions: DecisionRecord[] = (seed.decisions ?? []).map((d) => ({
    ...d,
  }));
  const events: EventRecord[] = [];
  let eventSeq = 0;
  let execSeq = 0;

  const NON_TERMINAL = new Set([
    "created",
    "running",
    "blocked_on_decision",
  ]);

  return {
    _features: features,
    _executions: executions,
    _decisions: decisions,
    _events: events,
    projects: {
      async upsert(input) {
        const existing = projects.get(input.id);
        const now = 1_700_000_000_000;
        const record: ProjectRecord = {
          id: input.id,
          name: input.name,
          workspacePath: input.workspacePath,
          repoPath: input.repoPath,
          defaultAgent: input.defaultAgent,
          defaultModel: input.defaultModel,
          createdAtMs: existing?.createdAtMs ?? now,
          updatedAtMs: now,
        };
        projects.set(input.id, record);
        return record;
      },
      async getById(id) {
        return projects.get(id) ?? null;
      },
      async list() {
        return [...projects.values()];
      },
    },
    features: {
      async upsert(input) {
        const key = `${input.projectId}/${input.id}`;
        const existing = features.get(key);
        const now = 1_700_000_000_000;
        const record: FeatureRecord = {
          id: input.id,
          projectId: input.projectId,
          status: input.status,
          observedSpecVersion: input.observedSpecVersion ?? null,
          branchName: input.branchName ?? null,
          worktreePath: input.worktreePath ?? null,
          githubPrNumber: input.githubPrNumber ?? null,
          githubPrUrl: input.githubPrUrl ?? null,
          createdAtMs: existing?.createdAtMs ?? now,
          updatedAtMs: now,
        };
        features.set(key, record);
        return record;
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
        if (!existing) throw new ConflictError("feature missing");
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
      async create(input) {
        if (NON_TERMINAL.has(input.status)) {
          for (const e of executions.values()) {
            if (
              e.projectId === input.projectId &&
              e.featureId === input.featureId &&
              NON_TERMINAL.has(e.status)
            ) {
              throw new ConflictError(
                `Feature ${input.projectId}/${input.featureId} already has a non-terminal execution (${e.id})`,
              );
            }
          }
        }
        const now = 1_700_000_000_000;
        const id = `exec_${++execSeq}`;
        const runner = input.runner ?? null;
        const record: ExecutionRecord = {
          id,
          projectId: input.projectId,
          featureId: input.featureId,
          specVersion: input.specVersion,
          status: input.status,
          agent: input.agent,
          model: input.model,
          adapterSessionRef: input.adapterSessionRef ?? null,
          adapterKind: input.adapterKind ?? null,
          worktreePath: input.worktreePath ?? null,
          baseBranch: input.baseBranch ?? null,
          baseSha: input.baseSha ?? null,
          callbackTokenHash: input.callbackTokenHash ?? null,
          runnerPid: runner?.pid ?? null,
          runnerStartedAtMs: runner?.startedAtMs ?? null,
          runnerFingerprint: runner?.fingerprint ?? null,
          startedAtMs: input.startedAtMs ?? null,
          endedAtMs: null,
          exitSummary: null,
          createdAtMs: now,
          updatedAtMs: now,
        };
        executions.set(id, record);
        return record;
      },
      async getById(id) {
        return executions.get(id) ?? null;
      },
      async getNonTerminalByFeature(projectId, featureId) {
        for (const e of executions.values()) {
          if (
            e.projectId === projectId &&
            e.featureId === featureId &&
            NON_TERMINAL.has(e.status)
          ) {
            return e;
          }
        }
        return null;
      },
      async listByFeature(projectId, featureId) {
        return [...executions.values()].filter(
          (e) => e.projectId === projectId && e.featureId === featureId,
        );
      },
      async update(id, patch) {
        const existing = executions.get(id);
        if (!existing) throw new ConflictError("execution missing");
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
        if (idx < 0) throw new ConflictError(`Decision not found: ${id}`);
        const existing = decisions[idx]!;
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
}

function createWorkspace(specVersion = 1): ProjectWorkspacePort & {
  specVersion: number;
} {
  const port = {
    specVersion,
    async loadApprovedSpecification({ featureId }: { featureId: string }) {
      return {
        featureId,
        title: "Inventory redesign",
        specVersion: port.specVersion,
        body: "# Spec\n\nDo the thing.",
        productStatus: "approved" as const,
      };
    },
    async writeFeatureDecision(input: {
      featureId: string;
      decisionId: string;
    }) {
      return {
        relativePath: `features/${input.featureId}/decisions/${input.decisionId}.md`,
      };
    },
  };
  return port;
}

function seedProject(opts?: { specVersion?: number }) {
  const specVersion = opts?.specVersion ?? 1;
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
  const persistence = createMemoryPersistence({ project });
  const workspace = createWorkspace(specVersion);
  const clock: ClockPort = { nowMs: () => 1_700_000_100_000 };
  let idSeq = 0;
  const ids: IdPort = {
    createId: () => {
      idSeq += 1;
      return `id_${idSeq}`;
    },
  };
  const git = createFakeGitPort();
  const github = createFakeGitHubPort();
  const liveness: ProcessLivenessPort = {
    check: () => ({ status: "alive" }),
  };

  return { persistence, workspace, clock, ids, git, github, liveness, project };
}

function seedReadyWorld(opts?: { specVersion?: number }) {
  const world = seedProject(opts);
  const feature: FeatureRecord = {
    id: "TCG-200",
    projectId: "reliq",
    status: "ready",
    observedSpecVersion: null,
    branchName: null,
    worktreePath: null,
    githubPrNumber: null,
    githubPrUrl: null,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  void world.persistence.features.upsert({
    id: feature.id,
    projectId: feature.projectId,
    status: feature.status,
  });
  return world;
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 1000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("waitUntil timed out");
}

describe("startFeatureExecution", () => {
  it("upserts operational feature from approved workspace when SQLite row is missing", async () => {
    const world = seedProject();
    world.workspace.loadApprovedSpecification = async () => ({
      featureId: "TCG-200",
      title: "Bootstrap",
      specVersion: 3,
      body: "# ok",
      productStatus: "approved",
    });

    const result = await startFeatureExecution(
      {
        ...world,
        agent: createFakeAgentAdapter(),
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 1,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    const row = await world.persistence.features.getById("reliq", "TCG-200");
    expect(row).not.toBeNull();
    expect(row?.status).toBe("awaiting_human_review");
    expect(result.execution.specVersion).toBe(3);
    expect(result.feature.status).toBe("awaiting_human_review");
  });

  it("rejects missing feature when workspace spec is not approved", async () => {
    const world = seedProject();
    const upsertSpy = vi.spyOn(world.persistence.features, "upsert");
    world.workspace.loadApprovedSpecification = async () => ({
      featureId: "TCG-200",
      title: "Draft",
      specVersion: 1,
      body: "# draft",
      productStatus: "draft",
    });

    await expect(
      startFeatureExecution(
        {
          ...world,
          agent: createFakeAgentAdapter(),
          worktreeRoot: "/wt",
          baseBranch: "main",
          getPid: () => 1,
        },
        { projectId: "reliq", featureId: "TCG-200" },
      ),
    ).rejects.toThrow(ValidationError);

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(
      await world.persistence.features.getById("reliq", "TCG-200"),
    ).toBeNull();
  });

  it("does not upsert when loadApprovedSpecification rejects draft", async () => {
    const world = seedProject();
    const upsertSpy = vi.spyOn(world.persistence.features, "upsert");
    world.workspace.loadApprovedSpecification = async () => {
      throw new ValidationError(
        "Feature TCG-200 is draft; only approved specifications can be loaded for execution",
      );
    };

    await expect(
      startFeatureExecution(
        {
          ...world,
          agent: createFakeAgentAdapter(),
          worktreeRoot: "/wt",
          baseBranch: "main",
          getPid: () => 1,
        },
        { projectId: "reliq", featureId: "TCG-200" },
      ),
    ).rejects.toThrow(/draft/i);

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(
      await world.persistence.features.getById("reliq", "TCG-200"),
    ).toBeNull();
  });

  it("does not upsert-clobber an existing non-ready feature", async () => {
    const world = seedReadyWorld();
    await world.persistence.features.update("reliq", "TCG-200", {
      status: "awaiting_human_review",
      observedSpecVersion: 1,
      branchName: "feature/TCG-200-inventory",
      worktreePath: "/wt/reliq/TCG-200",
    });
    const upsertSpy = vi.spyOn(world.persistence.features, "upsert");

    const result = await startFeatureExecution(
      {
        ...world,
        agent: createFakeAgentAdapter(),
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 1,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(result.feature.status).toBe("awaiting_human_review");
    expect(result.execution.status).toBe("completed");
  });

  it("moves feature/execution to running while agent is in flight", async () => {
    const world = seedReadyWorld();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const agent = createFakeAgentAdapter({
      async *startEvents() {
        yield { type: "execution_started" };
        await gate;
        yield { type: "execution_completed", summary: "done" };
      },
    });

    const deps: OrchestratorDeps = {
      ...world,
      agent,
      worktreeRoot: "/wt",
      baseBranch: "main",
      getPid: () => 4242,
    };

    const started = startFeatureExecution(deps, {
      projectId: "reliq",
      featureId: "TCG-200",
    });

    await waitUntil(async () => {
      const e = await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
      return e?.status === "running" && e.runnerPid === 4242;
    });

    const midFeature = await world.persistence.features.getById(
      "reliq",
      "TCG-200",
    );
    const midExec = await world.persistence.executions.getNonTerminalByFeature(
      "reliq",
      "TCG-200",
    );
    expect(midFeature?.status).toBe("running");
    expect(midExec?.status).toBe("running");
    expect(midExec?.adapterSessionRef).toBe("fake-session-1");
    expect(midExec?.runnerPid).toBe(4242);
    expect(midExec?.runnerFingerprint).toBeTruthy();

    release();
    const result = await started;
    expect(result.feature.status).toBe("awaiting_human_review");
    expect(result.execution.status).toBe("completed");
    expect(result.execution.runnerPid).toBeNull();
  });

  it("ask path blocks on decision when agent exits with pending ask", async () => {
    const world = seedReadyWorld();
    let capturedToken: string | undefined;

    const agent = createFakeAgentAdapter({
      async *startEvents(input) {
        yield { type: "execution_started" };
        capturedToken = input.callbackContext.token;
        await requestDecision(
          {
            persistence: world.persistence,
            workspace: world.workspace,
            clock: world.clock,
            ids: world.ids,
          },
          {
            projectId: input.callbackContext.projectId,
            featureId: input.callbackContext.featureId,
            executionId: input.callbackContext.executionId,
            token: input.callbackContext.token,
            type: "product",
            question: "Max slots?",
          },
        );
      },
    });

    const deps: OrchestratorDeps = {
      ...world,
      agent,
      worktreeRoot: "/wt",
      baseBranch: "main",
      getPid: () => 99,
    };

    const result = await startFeatureExecution(deps, {
      projectId: "reliq",
      featureId: "TCG-200",
    });

    expect(capturedToken).toBeTruthy();
    expect(result.feature.status).toBe("needs_decision");
    expect(result.execution.status).toBe("blocked_on_decision");
    const pending = await world.persistence.decisions.getPendingByFeature(
      "reliq",
      "TCG-200",
    );
    expect(pending?.question).toBe("Max slots?");
  });

  it("rejects duplicate non-terminal start", async () => {
    const world = seedReadyWorld();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const agent = createFakeAgentAdapter({
      async *startEvents() {
        yield { type: "execution_started" };
        await gate;
        yield { type: "execution_completed" };
      },
    });
    const deps: OrchestratorDeps = {
      ...world,
      agent,
      worktreeRoot: "/wt",
      baseBranch: "main",
      getPid: () => 1,
    };

    const first = startFeatureExecution(deps, {
      projectId: "reliq",
      featureId: "TCG-200",
    });
    await waitUntil(async () => {
      const f = await world.persistence.features.getById("reliq", "TCG-200");
      return f?.status === "running";
    });

    await expect(
      startFeatureExecution(deps, {
        projectId: "reliq",
        featureId: "TCG-200",
      }),
    ).rejects.toThrow(ConflictError);

    release();
    await first;
  });

  it("exit with pending decision stays blocked (not failed)", async () => {
    const world = seedReadyWorld();
    const agent = createFakeAgentAdapter({
      async *startEvents(input) {
        yield { type: "execution_started" };
        await requestDecision(
          {
            persistence: world.persistence,
            workspace: world.workspace,
            clock: world.clock,
            ids: world.ids,
          },
          {
            projectId: input.callbackContext.projectId,
            featureId: input.callbackContext.featureId,
            executionId: input.callbackContext.executionId,
            token: input.callbackContext.token,
            type: "product",
            question: "Choose path?",
          },
        );
        // stream ends without execution_completed / failed
      },
    });

    const result = await startFeatureExecution(
      {
        ...world,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 7,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    expect(result.feature.status).toBe("needs_decision");
    expect(result.execution.status).toBe("blocked_on_decision");
    expect(result.execution.exitSummary).not.toMatch(/fail/i);
  });

  it("calls refreshBaseBranch before ensureFeatureBranch and before agent.start", async () => {
    const world = seedReadyWorld();
    const order: string[] = [];
    const git = createFakeGitPort({
      refreshBaseBranch: async () => {
        order.push("refresh");
        return { baseSha: "abc1234deadbeef" };
      },
      ensureFeatureBranch: async (input) => {
        order.push("branch");
        expect(input.baseSha).toBe("abc1234deadbeef");
        expect(input.baseBranch).toBe("dev");
        return { branchName: input.branchName, created: true };
      },
      ensureWorktree: async (input) => {
        order.push("worktree");
        return { worktreePath: input.worktreePath, created: true };
      },
    });
    const agent = createFakeAgentAdapter({
      async *startEvents(input) {
        order.push("agent");
        expect(input.workspacePath).toBe("/wt/reliq/TCG-200");
        yield { type: "execution_started" };
        yield { type: "execution_completed", summary: "done" };
      },
    });

    const result = await startFeatureExecution(
      {
        ...world,
        git,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "dev",
        getPid: () => 1,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    expect(order).toEqual(["refresh", "branch", "worktree", "agent"]);
    expect(git.calls.map((c) => c.method).slice(0, 3)).toEqual([
      "refreshBaseBranch",
      "ensureFeatureBranch",
      "ensureWorktree",
    ]);
    expect(result.execution.baseBranch).toBe("dev");
    expect(result.execution.baseSha).toBe("abc1234deadbeef");
  });

  it("persists base_branch and base_sha on the execution", async () => {
    const world = seedReadyWorld();
    const git = createFakeGitPort({
      refreshBaseBranch: async () => ({ baseSha: "sha_persist_1" }),
    });
    const result = await startFeatureExecution(
      {
        ...world,
        git,
        agent: createFakeAgentAdapter(),
        worktreeRoot: "/wt",
        baseBranch: "dev",
        getPid: () => 2,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    expect(result.execution.baseBranch).toBe("dev");
    expect(result.execution.baseSha).toBe("sha_persist_1");
    const stored = await world.persistence.executions.getById(
      result.execution.id,
    );
    expect(stored?.baseBranch).toBe("dev");
    expect(stored?.baseSha).toBe("sha_persist_1");
  });

  it("refuses agent start when refreshBaseBranch fails", async () => {
    const world = seedReadyWorld();
    let agentStarted = false;
    const git = createFakeGitPort({
      refreshBaseBranch: async () => {
        throw new ConflictError("Local base branch 'dev' is dirty");
      },
    });
    const agent = createFakeAgentAdapter({
      async *startEvents() {
        agentStarted = true;
        yield { type: "execution_started" };
      },
    });

    await expect(
      startFeatureExecution(
        {
          ...world,
          git,
          agent,
          worktreeRoot: "/wt",
          baseBranch: "dev",
          getPid: () => 3,
        },
        { projectId: "reliq", featureId: "TCG-200" },
      ),
    ).rejects.toThrow(/dirty/i);

    expect(agentStarted).toBe(false);
    expect(git.calls.map((c) => c.method)).toEqual(["refreshBaseBranch"]);
    const exec = await world.persistence.executions.getNonTerminalByFeature(
      "reliq",
      "TCG-200",
    );
    expect(exec).toBeNull();
  });

  it("isolates two features into distinct worktrees for agent workspace", async () => {
    const world = seedReadyWorld();
    await world.persistence.features.upsert({
      id: "TCG-201",
      projectId: "reliq",
      status: "ready",
    });
    const workspaces: string[] = [];
    const agentA = createFakeAgentAdapter({
      async *startEvents(input) {
        workspaces.push(input.workspacePath);
        yield { type: "execution_started" };
        yield { type: "execution_completed", summary: "done" };
      },
    });
    const depsBase = {
      ...world,
      worktreeRoot: "/wt",
      baseBranch: "dev",
      getPid: () => 4,
    };

    const a = await startFeatureExecution(
      { ...depsBase, agent: agentA },
      { projectId: "reliq", featureId: "TCG-200" },
    );
    await world.persistence.features.update("reliq", "TCG-200", {
      status: "complete",
    });
    await world.persistence.executions.update(a.execution.id, {
      status: "completed",
      endedAtMs: 1,
    });

    const agentB = createFakeAgentAdapter({
      sessionRef: "fake-session-2",
      async *startEvents(input) {
        workspaces.push(input.workspacePath);
        yield { type: "execution_started" };
        yield { type: "execution_completed", summary: "done" };
      },
    });
    const b = await startFeatureExecution(
      { ...depsBase, agent: agentB },
      { projectId: "reliq", featureId: "TCG-201" },
    );

    expect(a.feature.worktreePath).toBe("/wt/reliq/TCG-200");
    expect(b.feature.worktreePath).toBe("/wt/reliq/TCG-201");
    expect(workspaces[0]).toBe("/wt/reliq/TCG-200");
    expect(workspaces[1]).toBe("/wt/reliq/TCG-201");
    expect(workspaces[0]).not.toBe(workspaces[1]);
  });
});

describe("answer / resume / complete", () => {
  async function startAskBlocked(world: ReturnType<typeof seedReadyWorld>) {
    const agent = createFakeAgentAdapter({
      async *startEvents(input) {
        yield { type: "execution_started" };
        await requestDecision(
          {
            persistence: world.persistence,
            workspace: world.workspace,
            clock: world.clock,
            ids: world.ids,
          },
          {
            projectId: input.callbackContext.projectId,
            featureId: input.callbackContext.featureId,
            executionId: input.callbackContext.executionId,
            token: input.callbackContext.token,
            type: "product",
            question: "Max slots?",
            options: ["20", "40"],
          },
        );
      },
    });

    await startFeatureExecution(
      {
        ...world,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 11,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );
  }

  it("answer leaves needs_decision / blocked_on_decision (does not resume)", async () => {
    const world = seedReadyWorld();
    await startAskBlocked(world);

    const answered = await answerDecision(
      {
        persistence: world.persistence,
        workspace: world.workspace,
        clock: world.clock,
        ids: world.ids,
      },
      { projectId: "reliq", featureId: "TCG-200", answer: "40" },
    );

    expect(answered.decision.status).toBe("answered");
    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const execution =
      await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
    expect(feature?.status).toBe("needs_decision");
    expect(execution?.status).toBe("blocked_on_decision");
  });

  it("resume moves to running then completes to awaiting_human_review", async () => {
    const world = seedReadyWorld();
    await startAskBlocked(world);
    await answerDecision(
      {
        persistence: world.persistence,
        workspace: world.workspace,
        clock: world.clock,
        ids: world.ids,
      },
      { projectId: "reliq", featureId: "TCG-200", answer: "40" },
    );

    let sawRunning = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const baseAgent = createFakeAgentAdapter({
      sessionRef: "fake-session-1",
      async *resumeEvents() {
        yield { type: "execution_started" };
        sawRunning = true;
        await gate;
        yield { type: "execution_completed", summary: "finished after answer" };
      },
    });
    const agent = {
      ...baseAgent,
      async resume(input: Parameters<typeof baseAgent.resume>[0]) {
        const run = await baseAgent.resume(input);
        return { ...run, sessionRef: "fake-session-resumed" };
      },
    };

    const resumed = resumeFeatureExecution(
      {
        ...world,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 22,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    await waitUntil(() => sawRunning);
    const mid = await world.persistence.features.getById("reliq", "TCG-200");
    const midExec =
      await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
    expect(mid?.status).toBe("running");
    expect(midExec?.status).toBe("running");
    expect(midExec?.adapterSessionRef).toBe("fake-session-resumed");

    release();
    const result = await resumed;
    expect(result.feature.status).toBe("awaiting_human_review");
    expect(result.execution.status).toBe("completed");
  });

  it("resume launch failure stays blocked and never claims running", async () => {
    const world = seedReadyWorld();
    await startAskBlocked(world);
    await answerDecision(
      {
        persistence: world.persistence,
        workspace: world.workspace,
        clock: world.clock,
        ids: world.ids,
      },
      { projectId: "reliq", featureId: "TCG-200", answer: "40" },
    );

    const baseAgent = createFakeAgentAdapter({ sessionRef: "fake-session-1" });
    const agent = {
      ...baseAgent,
      async resume() {
        throw new Error("adapter resume failed");
      },
    };

    await expect(
      resumeFeatureExecution(
        {
          ...world,
          agent,
          worktreeRoot: "/wt",
          baseBranch: "main",
          getPid: () => 55,
        },
        { projectId: "reliq", featureId: "TCG-200" },
      ),
    ).rejects.toThrow(/adapter resume failed/);

    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const execution =
      await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
    expect(feature?.status).toBe("needs_decision");
    expect(execution?.status).toBe("blocked_on_decision");
  });

  it("completeFeature transitions awaiting_human_review → complete", async () => {
    const world = seedReadyWorld();
    const agent = createFakeAgentAdapter();
    await startFeatureExecution(
      {
        ...world,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 33,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    const result = await completeFeature(
      {
        ...world,
        agent,
        worktreeRoot: "/wt",
        baseBranch: "main",
        getPid: () => 33,
      },
      { projectId: "reliq", featureId: "TCG-200" },
    );

    expect(result.feature.status).toBe("complete");
  });

  it("resume throws StaleSpecError when workspace specVersion ≠ pinned", async () => {
    const world = seedReadyWorld({ specVersion: 1 });
    await startAskBlocked(world);
    await answerDecision(
      {
        persistence: world.persistence,
        workspace: world.workspace,
        clock: world.clock,
        ids: world.ids,
      },
      { projectId: "reliq", featureId: "TCG-200", answer: "40" },
    );

    world.workspace.specVersion = 2;

    await expect(
      resumeFeatureExecution(
        {
          ...world,
          agent: createFakeAgentAdapter(),
          worktreeRoot: "/wt",
          baseBranch: "main",
          getPid: () => 44,
        },
        { projectId: "reliq", featureId: "TCG-200" },
      ),
    ).rejects.toThrow(StaleSpecError);

    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const execution =
      await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
    expect(feature?.status).toBe("needs_decision");
    expect(execution?.status).toBe("blocked_on_decision");
  });
});

describe("reconcileProject", () => {
  it("marks interrupted + recovery_required when runner identity is insufficient", async () => {
    const world = seedReadyWorld();
    await world.persistence.features.update("reliq", "TCG-200", {
      status: "running",
      branchName: "feature/TCG-200-inventory",
      worktreePath: "/wt/reliq/TCG-200",
      observedSpecVersion: 1,
    });
    const execution = await world.persistence.executions.create({
      projectId: "reliq",
      featureId: "TCG-200",
      specVersion: 1,
      status: "running",
      agent: "cursor",
      model: "auto",
      adapterSessionRef: "sess",
      adapterKind: "fake",
      worktreePath: "/wt/reliq/TCG-200",
      // intentionally incomplete identity
      runner: null,
      startedAtMs: 100,
    });
    expect(execution.runnerPid).toBeNull();

    const result = await reconcileProject(
      {
        persistence: world.persistence,
        clock: world.clock,
        liveness: world.liveness,
      },
      "reliq",
    );

    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const exec = await world.persistence.executions.getById(execution.id);
    expect(feature?.status).toBe("interrupted");
    expect(exec?.status).toBe("interrupted");
    expect(exec?.exitSummary).toMatch(/recovery_required/);
    expect(result.interruptedExecutionIds).toContain(execution.id);
  });

  it("preserves needs_decision when pending decision exists", async () => {
    const world = seedReadyWorld();
    await world.persistence.features.update("reliq", "TCG-200", {
      status: "needs_decision",
    });
    const execution = await world.persistence.executions.create({
      projectId: "reliq",
      featureId: "TCG-200",
      specVersion: 1,
      status: "blocked_on_decision",
      agent: "cursor",
      model: "auto",
    });
    await world.persistence.decisions.create({
      id: "dec_pending",
      projectId: "reliq",
      featureId: "TCG-200",
      executionId: execution.id,
      specVersion: 1,
      status: "pending",
      type: "product",
      question: "?",
    });

    await reconcileProject(
      {
        persistence: world.persistence,
        clock: world.clock,
        liveness: world.liveness,
      },
      "reliq",
    );

    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const exec = await world.persistence.executions.getById(execution.id);
    expect(feature?.status).toBe("needs_decision");
    expect(exec?.status).toBe("blocked_on_decision");
  });

  it("terminalizes orphaned created without moving ready feature", async () => {
    const world = seedReadyWorld();
    // Feature stays ready (crash before agent start / START claim)
    const execution = await world.persistence.executions.create({
      projectId: "reliq",
      featureId: "TCG-200",
      specVersion: 1,
      status: "created",
      agent: "cursor",
      model: "auto",
      startedAtMs: 100,
    });

    const result = await reconcileProject(
      {
        persistence: world.persistence,
        clock: world.clock,
        liveness: world.liveness,
      },
      "reliq",
    );

    const feature = await world.persistence.features.getById("reliq", "TCG-200");
    const exec = await world.persistence.executions.getById(execution.id);
    expect(feature?.status).toBe("ready");
    expect(exec?.status).toBe("interrupted");
    expect(exec?.exitSummary).toMatch(/recovery_required/);
    expect(result.interruptedExecutionIds).toContain(execution.id);

    // START is unblocked: no non-terminal execution remains
    const nonTerminal =
      await world.persistence.executions.getNonTerminalByFeature(
        "reliq",
        "TCG-200",
      );
    expect(nonTerminal).toBeNull();
  });
});

describe("fake helpers", () => {
  it("FakeGitHubPort skips by default", async () => {
    const github = createFakeGitHubPort();
    const result = await github.ensureDraftFeaturePr({
      repoPath: "/repos/reliq",
      branchName: "feature/x",
      baseBranch: "main",
      title: "t",
      body: "b",
    });
    expect(result.status).toBe("skipped");
  });

  it("FakeAgentAdapter resume requires matching sessionRef", async () => {
    const agent = createFakeAgentAdapter({ sessionRef: "fake-session-1" });
    await expect(
      agent.resume({
        executionId: "e",
        sessionRef: "other",
        workspacePath: "/wt",
        spec: {
          featureId: "TCG-200",
          title: "t",
          specVersion: 1,
          body: "b",
          productStatus: "approved",
        },
        answer: {
          decisionId: "d",
          answer: "40",
          answeredAtMs: 1,
          question: "?",
          type: "product",
        },
        callbackContext: {
          projectId: "reliq",
          featureId: "TCG-200",
          executionId: "e",
          token: "t",
        },
      }),
    ).rejects.toThrow(/sessionRef/);
  });
});
