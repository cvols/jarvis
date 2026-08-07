import type { JarvisApi } from "../api.js";
import {
  formatLifecycleResult,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type ResumeCommandInput = {
  featureId: string;
  project?: string;
};

export async function runResume(
  api: Pick<JarvisApi, "resolveProject" | "resume">,
  input: ResumeCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const result = await api.resume(projectId, input.featureId);
  renderLines(
    writer,
    formatLifecycleResult({
      action: "resumed",
      feature: result.feature,
      execution: result.execution,
    }),
  );
}
