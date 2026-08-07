import type { JarvisApi } from "../api.js";
import {
  formatDecisionResult,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type AnswerCommandInput = {
  featureId: string;
  answer: string;
  decisionId?: string;
  project?: string;
};

export async function runAnswer(
  api: Pick<JarvisApi, "resolveProject" | "answer">,
  input: AnswerCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const result = await api.answer({
    projectId,
    featureId: input.featureId,
    decisionId: input.decisionId,
    answer: input.answer,
  });
  renderLines(writer, formatDecisionResult("answer", result.decision));
}
