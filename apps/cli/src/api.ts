import {
  answerDecision,
  completeFeature,
  reconcileAll,
  requestDecision,
  resolveProjectId,
  resumeFeatureExecution,
  startFeatureExecution,
  type AgentAdapter,
  type AgentEvent,
  type AnswerDecisionResult,
  type ClockPort,
  type EventRecord,
  type FeatureRecord,
  type GitHubPort,
  type GitPort,
  type IdPort,
  type LifecycleResult,
  type PersistencePort,
  type ProcessLivenessPort,
  type ProjectRecord,
  type ProjectWorkspacePort,
  type RequestDecisionResult,
  NotFoundError,
} from "@jarvis/core";
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import type { FeatureDetailView, FeatureStatusRow, ProjectStatusView } from "./render.js";
import { renderAgentEvent, type RenderWriter } from "./render.js";
import {
  missingProjectMessage,
  registerProject,
  type RegisterProjectInput,
} from "./project-register.js";

export type JarvisApi = {
  resolveProject: (flag?: string) => string;
  registerProject: (input: RegisterProjectInput) => Promise<ProjectRecord>;
  start: (projectId: string, featureId: string) => Promise<LifecycleResult>;
  resume: (projectId: string, featureId: string) => Promise<LifecycleResult>;
  complete: (
    projectId: string,
    featureId: string,
  ) => Promise<{ feature: FeatureRecord }>;
  answer: (input: {
    projectId: string;
    featureId: string;
    decisionId?: string;
    answer: string;
  }) => Promise<AnswerDecisionResult>;
  ask: (input: {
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
  }) => Promise<RequestDecisionResult>;
  status: (projectId: string) => Promise<ProjectStatusView>;
  show: (projectId: string, featureId: string) => Promise<FeatureDetailView>;
  history: (projectId: string, featureId: string) => Promise<EventRecord[]>;
};

export type CreateJarvisApiDeps = {
  persistence: PersistencePort;
  workspace: ProjectWorkspacePort;
  agent: AgentAdapter;
  git: GitPort;
  github: GitHubPort;
  clock: ClockPort;
  ids: IdPort;
  liveness: ProcessLivenessPort;
  worktreeRoot: string;
  projectsRoot: string;
  home: string;
  baseBranch?: string;
  defaultProject?: string;
  writer: RenderWriter;
  /** Skip reconcile (tests). Default false. */
  skipReconcile?: boolean;
};

function withRenderedEvents(
  agent: AgentAdapter,
  writer: RenderWriter,
  featureIdFor: (input: { featureId?: string }) => string | undefined,
): AgentAdapter {
  return {
    kind: agent.kind,
    async start(input) {
      const run = await agent.start(input);
      const featureId = featureIdFor({
        featureId: input.callbackContext.featureId,
      });
      return {
        sessionRef: run.sessionRef,
        events: teeEvents(run.events, writer, featureId),
      };
    },
    async resume(input) {
      const run = await agent.resume(input);
      const featureId = featureIdFor({
        featureId: input.callbackContext.featureId,
      });
      return {
        sessionRef: run.sessionRef,
        events: teeEvents(run.events, writer, featureId),
      };
    },
  };
}

async function* teeEvents(
  events: AsyncIterable<AgentEvent>,
  writer: RenderWriter,
  featureId: string | undefined,
): AsyncGenerator<AgentEvent> {
  for await (const event of events) {
    renderAgentEvent(writer, event, featureId ? { featureId } : undefined);
    yield event;
  }
}

async function buildFeatureStatusRow(
  persistence: PersistencePort,
  feature: FeatureRecord,
): Promise<FeatureStatusRow> {
  const [pendingDecision, activeExecution] = await Promise.all([
    persistence.decisions.getPendingByFeature(feature.projectId, feature.id),
    persistence.executions.getNonTerminalByFeature(
      feature.projectId,
      feature.id,
    ),
  ]);
  return { feature, pendingDecision, activeExecution };
}

/**
 * Resolve the project base branch from workspace config.toml (`defaultBranch`).
 * Explicit CreateJarvisApiDeps.baseBranch wins when set (tests / overrides).
 */
export function resolveProjectBaseBranch(
  workspacePath: string,
  override?: string,
): string {
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  const configPath = path.join(workspacePath, "config.toml");
  if (!fs.existsSync(configPath)) {
    return "main";
  }
  try {
    const parsed = parseToml(fs.readFileSync(configPath, "utf8")) as Record<
      string,
      unknown
    >;
    if (
      typeof parsed.defaultBranch === "string" &&
      parsed.defaultBranch.trim().length > 0
    ) {
      return parsed.defaultBranch.trim();
    }
  } catch {
    // fall through to default
  }
  return "main";
}

export function createJarvisApi(deps: CreateJarvisApiDeps): JarvisApi {
  const {
    persistence,
    workspace,
    git,
    github,
    clock,
    ids,
    liveness,
    worktreeRoot,
    projectsRoot,
    home,
    baseBranch,
    defaultProject,
    writer,
  } = deps;

  const agent = withRenderedEvents(deps.agent, writer, (input) => input.featureId);

  const orchestratorDepsBase = {
    persistence,
    workspace,
    agent,
    git,
    github,
    clock,
    ids,
    worktreeRoot,
  };

  const decisionDeps = {
    persistence,
    workspace,
    clock,
    ids,
  };

  async function ensureReconciled(): Promise<void> {
    if (deps.skipReconcile) return;
    await reconcileAll({ persistence, clock, liveness });
  }

  async function resolveBaseBranchForProject(projectId: string): Promise<string> {
    const project = await persistence.projects.getById(projectId);
    if (!project) {
      throw new NotFoundError(missingProjectMessage(projectId));
    }
    return resolveProjectBaseBranch(project.workspacePath, baseBranch);
  }

  return {
    resolveProject(flag?: string) {
      return resolveProjectId({ flag, defaultProject });
    },

    registerProject(input) {
      return registerProject(
        { persistence, projectsRoot, home },
        input,
      );
    },

    async start(projectId, featureId) {
      await ensureReconciled();
      const resolvedBase = await resolveBaseBranchForProject(projectId);
      return startFeatureExecution(
        { ...orchestratorDepsBase, baseBranch: resolvedBase },
        { projectId, featureId },
      );
    },

    async resume(projectId, featureId) {
      await ensureReconciled();
      const resolvedBase = await resolveBaseBranchForProject(projectId);
      return resumeFeatureExecution(
        { ...orchestratorDepsBase, baseBranch: resolvedBase },
        { projectId, featureId },
      );
    },

    async complete(projectId, featureId) {
      await ensureReconciled();
      const resolvedBase = await resolveBaseBranchForProject(projectId);
      return completeFeature(
        { ...orchestratorDepsBase, baseBranch: resolvedBase },
        { projectId, featureId },
      );
    },

    async answer(input) {
      await ensureReconciled();
      return answerDecision(decisionDeps, input);
    },

    async ask(input) {
      // ask is agent-facing; do not reconcile mid-run (would risk interrupting self)
      return requestDecision(decisionDeps, input);
    },

    async status(projectId) {
      await ensureReconciled();
      const project = await persistence.projects.getById(projectId);
      if (!project) {
        throw new NotFoundError(missingProjectMessage(projectId));
      }
      const features = await persistence.features.listByProject(projectId);
      const rows = await Promise.all(
        features.map((feature) => buildFeatureStatusRow(persistence, feature)),
      );
      return { project, features: rows };
    },

    async show(projectId, featureId) {
      await ensureReconciled();
      const project = await persistence.projects.getById(projectId);
      if (!project) {
        throw new NotFoundError(missingProjectMessage(projectId));
      }
      const feature = await persistence.features.getById(projectId, featureId);
      if (!feature) {
        throw new NotFoundError(
          `Feature not found: ${projectId}/${featureId}`,
        );
      }
      const [pendingDecision, executions, decisions] = await Promise.all([
        persistence.decisions.getPendingByFeature(projectId, featureId),
        persistence.executions.listByFeature(projectId, featureId),
        persistence.decisions.listByFeature(projectId, featureId),
      ]);
      return {
        project,
        feature,
        pendingDecision,
        executions,
        decisions,
      };
    },

    async history(projectId, featureId) {
      await ensureReconciled();
      const feature = await persistence.features.getById(projectId, featureId);
      if (!feature) {
        throw new NotFoundError(
          `Feature not found: ${projectId}/${featureId}`,
        );
      }
      return persistence.events.listByFeature(projectId, featureId);
    },
  };
}
