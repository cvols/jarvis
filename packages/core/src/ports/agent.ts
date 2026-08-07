import type {
  AgentRun,
  ApprovedSpecification,
  AnsweredDecisionView,
  CallbackContext,
} from "../types.js";

export type StartExecutionInput = {
  executionId: string;
  workspacePath: string;
  spec: ApprovedSpecification;
  agent: string;
  model: string;
  callbackContext: CallbackContext;
};

export type ResumeExecutionInput = {
  executionId: string;
  sessionRef: string;
  workspacePath: string;
  spec: ApprovedSpecification;
  answer: AnsweredDecisionView;
  callbackContext: CallbackContext;
};

export interface AgentAdapter {
  readonly kind: string;
  start(input: StartExecutionInput): Promise<AgentRun>;
  resume(input: ResumeExecutionInput): Promise<AgentRun>;
}
