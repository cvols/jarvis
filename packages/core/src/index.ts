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
  hashCallbackToken,
  requestDecision,
} from "./orchestrator.js";
export type {
  AnswerDecisionInput,
  AnswerDecisionResult,
  DecisionDeps,
  RequestDecisionInput,
  RequestDecisionResult,
} from "./orchestrator.js";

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
  LoadApprovedSpecificationInput,
  PersistencePort,
  ProjectRepo,
  ProjectUpsertInput,
  ProjectWorkspacePort,
  ResumeExecutionInput,
  StartExecutionInput,
  WriteFeatureDecisionInput,
  WriteFeatureDecisionResult,
} from "./ports/index.js";

export {
  createFakeGitPort,
} from "./testing/fake-git.js";
export type {
  FakeGitCall,
  FakeGitPort,
  FakeGitPortOptions,
} from "./testing/fake-git.js";
