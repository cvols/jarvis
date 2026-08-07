import type { JarvisApi } from "../api.js";
import {
  formatFeatureDetail,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type ShowCommandInput = {
  featureId: string;
  project?: string;
};

export async function runShow(
  api: Pick<JarvisApi, "resolveProject" | "show">,
  input: ShowCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const view = await api.show(projectId, input.featureId);
  renderLines(writer, formatFeatureDetail(view));
}
