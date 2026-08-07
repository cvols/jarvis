import type { JarvisApi } from "../api.js";
import {
  formatLifecycleResult,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type StartCommandInput = {
  featureId: string;
  project?: string;
};

export async function runStart(
  api: Pick<JarvisApi, "resolveProject" | "start">,
  input: StartCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const result = await api.start(projectId, input.featureId);
  renderLines(
    writer,
    formatLifecycleResult({
      action: "started",
      feature: result.feature,
      execution: result.execution,
    }),
  );
}
