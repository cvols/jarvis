import type { ApprovedSpecification } from "../types.js";

export type LoadApprovedSpecificationInput = {
  workspacePath: string;
  featureId: string;
};

export type WriteFeatureDecisionInput = {
  workspacePath: string;
  featureId: string;
  decisionId: string;
  type: string;
  question: string;
  answer: string;
  answeredAtMs: number;
  why?: string;
  options?: string[];
  recommendation?: string;
  repoContext?: string;
};

export type WriteFeatureDecisionResult = {
  relativePath: string;
};

export interface ProjectWorkspacePort {
  loadApprovedSpecification(
    input: LoadApprovedSpecificationInput,
  ): Promise<ApprovedSpecification>;
  writeFeatureDecision(
    input: WriteFeatureDecisionInput,
  ): Promise<WriteFeatureDecisionResult>;
}
