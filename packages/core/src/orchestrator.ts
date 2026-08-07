/**
 * Orchestrator façade - decision + lifecycle APIs.
 */
export {
  answerDecision,
  hashCallbackToken,
  requestDecision,
} from "./orchestrator/decisions.js";
export type {
  AnswerDecisionInput,
  AnswerDecisionResult,
  DecisionDeps,
  RequestDecisionInput,
  RequestDecisionResult,
} from "./orchestrator/decisions.js";

export {
  completeFeature,
  deriveFeatureBranchName,
  deriveWorktreePath,
  resumeFeatureExecution,
  startFeatureExecution,
} from "./orchestrator/lifecycle.js";
export type {
  CompleteFeatureInput,
  LifecycleResult,
  OrchestratorDeps,
  ResumeFeatureExecutionInput,
  StartFeatureExecutionInput,
} from "./orchestrator/lifecycle.js";
