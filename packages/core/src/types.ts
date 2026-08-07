export type FeatureStatus =
  | "ready"
  | "running"
  | "needs_decision"
  | "awaiting_human_review"
  | "complete"
  | "failed"
  | "interrupted";

export type ExecutionStatus =
  | "created"
  | "running"
  | "blocked_on_decision"
  | "completed"
  | "failed"
  | "interrupted";

export type DecisionStatus = "pending" | "answered";
export type DecisionScope = "feature" | "project";

export type ProductFeatureStatus = "draft" | "approved";

export type AgentEvent =
  | { type: "execution_started"; message?: string }
  | { type: "progress"; message: string }
  | { type: "tool_activity"; message: string }
  | { type: "execution_completed"; summary?: string }
  | { type: "execution_failed"; error: string }
  | { type: "execution_interrupted"; reason: string };

export type ApprovedSpecification = {
  featureId: string;
  title: string;
  specVersion: number;
  body: string;
  productStatus: ProductFeatureStatus;
};

export type CallbackContext = {
  projectId: string;
  featureId: string;
  executionId: string;
  token: string;
};

export type AgentRun = {
  sessionRef: string;
  events: AsyncIterable<AgentEvent>;
};

export type RunnerIdentity = {
  pid: number;
  startedAtMs: number;
  fingerprint: string; // e.g. hash(pid + startedAtMs + executionId)
};

export type AnsweredDecisionView = {
  decisionId: string;
  answer: string;
  answeredAtMs: number;
  question: string;
  type: string;
};

export type ProjectRecord = {
  id: string;
  name: string;
  workspacePath: string;
  repoPath: string;
  defaultAgent: string;
  defaultModel: string;
  createdAtMs: number;
  updatedAtMs: number;
};

export type FeatureRecord = {
  id: string;
  projectId: string;
  status: FeatureStatus;
  observedSpecVersion: number | null;
  branchName: string | null;
  worktreePath: string | null;
  githubPrNumber: number | null;
  githubPrUrl: string | null;
  createdAtMs: number;
  updatedAtMs: number;
};

export type ExecutionRecord = {
  id: string;
  projectId: string;
  featureId: string;
  specVersion: number;
  status: ExecutionStatus;
  agent: string;
  model: string;
  adapterSessionRef: string | null;
  adapterKind: string | null;
  worktreePath: string | null;
  baseBranch: string | null;
  baseSha: string | null;
  callbackTokenHash: string | null;
  runnerPid: number | null;
  runnerStartedAtMs: number | null;
  runnerFingerprint: string | null;
  startedAtMs: number | null;
  endedAtMs: number | null;
  exitSummary: string | null;
  createdAtMs: number;
  updatedAtMs: number;
};

export type DecisionRecord = {
  id: string;
  projectId: string;
  featureId: string;
  executionId: string;
  specVersion: number;
  status: DecisionStatus;
  type: string;
  question: string;
  why: string | null;
  optionsJson: string | null;
  recommendation: string | null;
  repoContext: string | null;
  answer: string | null;
  answeredAtMs: number | null;
  workspacePath: string | null;
  scope: DecisionScope;
  createdAtMs: number;
  updatedAtMs: number;
};

export type EventRecord = {
  id: string;
  projectId: string;
  featureId: string | null;
  executionId: string | null;
  type: string;
  payloadJson: string;
  createdAtMs: number;
};
