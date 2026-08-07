import type { JarvisApi } from "../api.js";
import { renderLines, type RenderWriter } from "../render.js";

export type CompleteCommandInput = {
  featureId: string;
  project?: string;
};

export async function runComplete(
  api: Pick<JarvisApi, "resolveProject" | "complete">,
  input: CompleteCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const result = await api.complete(projectId, input.featureId);
  renderLines(writer, [
    `completed: ${result.feature.id}`,
    `  feature status: ${result.feature.status}`,
  ]);
}
