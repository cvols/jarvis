import { ValidationError } from "@jarvis/core";
import type { JarvisApi } from "../api.js";
import {
  formatDecisionResult,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type AskCommandInput = {
  type: string;
  question: string;
  why?: string;
  options?: string[];
  recommendation?: string;
  repoContext?: string;
};

export type AskTrustedEnv = {
  JARVIS_PROJECT?: string;
  JARVIS_FEATURE_ID?: string;
  JARVIS_EXECUTION_ID?: string;
  JARVIS_CALLBACK_TOKEN?: string;
};

function requireEnv(env: AskTrustedEnv, key: keyof AskTrustedEnv): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new ValidationError(
      `Missing trusted callback env ${key} (agent runners inject JARVIS_*)`,
    );
  }
  return value;
}

/**
 * Agent-facing callback. Identity comes from trusted env, not --feature.
 */
export async function runAsk(
  api: Pick<JarvisApi, "ask">,
  input: AskCommandInput,
  env: AskTrustedEnv,
  writer: RenderWriter,
): Promise<void> {
  const projectId = requireEnv(env, "JARVIS_PROJECT");
  const featureId = requireEnv(env, "JARVIS_FEATURE_ID");
  const executionId = requireEnv(env, "JARVIS_EXECUTION_ID");
  const token = requireEnv(env, "JARVIS_CALLBACK_TOKEN");

  const result = await api.ask({
    projectId,
    featureId,
    executionId,
    token,
    type: input.type,
    question: input.question,
    why: input.why,
    options: input.options,
    recommendation: input.recommendation,
    repoContext: input.repoContext,
  });
  renderLines(writer, formatDecisionResult("ask", result.decision));
}
