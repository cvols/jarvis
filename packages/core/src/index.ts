export type {
  AgentEvent,
  AgentRun,
  AnsweredDecisionView,
  ApprovedSpecification,
  CallbackContext,
  DecisionRecord,
  DecisionScope,
  DecisionStatus,
  EventRecord,
  ExecutionRecord,
  ExecutionStatus,
  FeatureRecord,
  FeatureStatus,
  ProductFeatureStatus,
  ProjectRecord,
  RunnerIdentity,
} from "./types.js";

export {
  AuthError,
  ConflictError,
  JarvisError,
  NotFoundError,
  StaleSpecError,
  ValidationError,
} from "./errors.js";

export { resolveProjectId } from "./project-resolution.js";
export type { ResolveProjectIdInput } from "./project-resolution.js";

export { transitionFeature } from "./state/feature-machine.js";
export type { FeatureEvent } from "./state/feature-machine.js";
export { transitionExecution } from "./state/execution-machine.js";
export type { ExecutionEvent } from "./state/execution-machine.js";

export {
  answerDecision,
  completeFeature,
  deriveFeatureBranchName,
  deriveWorktreePath,
  hashCallbackToken,
  requestDecision,
  resumeFeatureExecution,
  startFeatureExecution,
} from "./orchestrator.js";
export type {
  AnswerDecisionInput,
  AnswerDecisionResult,
  CompleteFeatureInput,
  DecisionDeps,
  LifecycleResult,
  OrchestratorDeps,
  RequestDecisionInput,
  RequestDecisionResult,
  ResumeFeatureExecutionInput,
  StartFeatureExecutionInput,
} from "./orchestrator.js";

export {
  createForegroundRunner,
  fingerprintRunnerIdentity,
} from "./runner.js";
export type {
  ForegroundRunner,
  ForegroundRunnerDeps,
  RunnerOutcome,
} from "./runner.js";

export { reconcileAll, reconcileProject } from "./reconcile.js";
export type {
  ReconcileAllResult,
  ReconcileDeps,
  ReconcileProjectResult,
} from "./reconcile.js";

export type {
  AgentAdapter,
  ClockPort,
  DecisionAnswerPatch,
  DecisionCreateInput,
  DecisionRepo,
  EnsureDraftFeaturePrInput,
  EnsureDraftFeaturePrResult,
  EnsureFeatureBranchInput,
  EnsureFeatureBranchResult,
  EnsureUpstreamInput,
  EnsureUpstreamResult,
  EnsureWorktreeInput,
  EnsureWorktreeResult,
  EventAppendInput,
  EventRepo,
  ExecutionCreateInput,
  ExecutionPatch,
  ExecutionRepo,
  FeaturePatch,
  FeatureRepo,
  FeatureUpsertInput,
  GitHubPort,
  GitPort,
  IdPort,
  LinearPort,
  LivenessStatus,
  LoadApprovedSpecificationInput,
  PersistencePort,
  ProcessLivenessPort,
  ProjectRepo,
  ProjectUpsertInput,
  ProjectWorkspacePort,
  RefreshBaseBranchInput,
  RefreshBaseBranchResult,
  ResumeExecutionInput,
  StartExecutionInput,
  WriteFeatureDecisionInput,
  WriteFeatureDecisionResult,
} from "./ports/index.js";

export { createFakeGitPort } from "./testing/fake-git.js";
export type {
  FakeGitCall,
  FakeGitPort,
  FakeGitPortOptions,
} from "./testing/fake-git.js";

export { createFakeAgentAdapter } from "./testing/fake-agent.js";
export type {
  FakeAgentAdapter,
  FakeAgentAdapterOptions,
  FakeAgentEventSource,
  FakeAgentResumeEventSource,
} from "./testing/fake-agent.js";

export { createFakeGitHubPort } from "./testing/fake-github.js";
export type {
  FakeGitHubCall,
  FakeGitHubPort,
  FakeGitHubPortOptions,
} from "./testing/fake-github.js";
