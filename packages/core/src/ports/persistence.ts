import type {
  DecisionRecord,
  DecisionScope,
  DecisionStatus,
  EventRecord,
  ExecutionRecord,
  ExecutionStatus,
  FeatureRecord,
  FeatureStatus,
  ProjectRecord,
  RunnerIdentity,
} from "../types.js";

export type ProjectUpsertInput = {
  id: string;
  name: string;
  workspacePath: string;
  repoPath: string;
  defaultAgent: string;
  defaultModel: string;
};

export type FeatureUpsertInput = {
  id: string;
  projectId: string;
  status: FeatureStatus;
  observedSpecVersion?: number | null;
  branchName?: string | null;
  worktreePath?: string | null;
  githubPrNumber?: number | null;
  githubPrUrl?: string | null;
};

export type FeaturePatch = {
  status?: FeatureStatus;
  observedSpecVersion?: number | null;
  branchName?: string | null;
  worktreePath?: string | null;
  githubPrNumber?: number | null;
  githubPrUrl?: string | null;
};

export type ExecutionCreateInput = {
  projectId: string;
  featureId: string;
  specVersion: number;
  status: ExecutionStatus;
  agent: string;
  model: string;
  adapterSessionRef?: string | null;
  adapterKind?: string | null;
  worktreePath?: string | null;
  baseBranch?: string | null;
  baseSha?: string | null;
  callbackTokenHash?: string | null;
  runner?: RunnerIdentity | null;
  startedAtMs?: number | null;
};

export type ExecutionPatch = {
  status?: ExecutionStatus;
  adapterSessionRef?: string | null;
  adapterKind?: string | null;
  worktreePath?: string | null;
  callbackTokenHash?: string | null;
  runnerPid?: number | null;
  runnerStartedAtMs?: number | null;
  runnerFingerprint?: string | null;
  startedAtMs?: number | null;
  endedAtMs?: number | null;
  exitSummary?: string | null;
};

export type DecisionCreateInput = {
  id?: string;
  projectId: string;
  featureId: string;
  executionId: string;
  specVersion: number;
  status: DecisionStatus;
  type: string;
  question: string;
  why?: string | null;
  optionsJson?: string | null;
  recommendation?: string | null;
  repoContext?: string | null;
  scope?: DecisionScope;
};

export type DecisionAnswerPatch = {
  answer: string;
  answeredAtMs: number;
  workspacePath: string;
};

export type EventAppendInput = {
  id?: string;
  projectId: string;
  featureId?: string | null;
  executionId?: string | null;
  type: string;
  payloadJson: string;
  createdAtMs?: number;
};

export interface ProjectRepo {
  upsert(input: ProjectUpsertInput): Promise<ProjectRecord>;
  getById(id: string): Promise<ProjectRecord | null>;
  list(): Promise<ProjectRecord[]>;
}

export interface FeatureRepo {
  upsert(input: FeatureUpsertInput): Promise<FeatureRecord>;
  getById(projectId: string, featureId: string): Promise<FeatureRecord | null>;
  listByProject(projectId: string): Promise<FeatureRecord[]>;
  update(
    projectId: string,
    featureId: string,
    patch: FeaturePatch,
  ): Promise<FeatureRecord>;
}

export interface ExecutionRepo {
  create(input: ExecutionCreateInput): Promise<ExecutionRecord>;
  getById(id: string): Promise<ExecutionRecord | null>;
  getNonTerminalByFeature(
    projectId: string,
    featureId: string,
  ): Promise<ExecutionRecord | null>;
  listByFeature(
    projectId: string,
    featureId: string,
  ): Promise<ExecutionRecord[]>;
  update(id: string, patch: ExecutionPatch): Promise<ExecutionRecord>;
}

export interface DecisionRepo {
  create(input: DecisionCreateInput): Promise<DecisionRecord>;
  getById(id: string): Promise<DecisionRecord | null>;
  getPendingByFeature(
    projectId: string,
    featureId: string,
  ): Promise<DecisionRecord | null>;
  listByFeature(
    projectId: string,
    featureId: string,
  ): Promise<DecisionRecord[]>;
  markAnswered(id: string, patch: DecisionAnswerPatch): Promise<DecisionRecord>;
}

export interface EventRepo {
  append(input: EventAppendInput): Promise<EventRecord>;
  listByFeature(
    projectId: string,
    featureId: string,
  ): Promise<EventRecord[]>;
  listByExecution(executionId: string): Promise<EventRecord[]>;
}

export interface PersistencePort {
  projects: ProjectRepo;
  features: FeatureRepo;
  executions: ExecutionRepo;
  decisions: DecisionRepo;
  events: EventRepo;
}
