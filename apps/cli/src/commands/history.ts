import type { JarvisApi } from "../api.js";
import {
  formatHistory,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type HistoryCommandInput = {
  featureId: string;
  project?: string;
};

export async function runHistory(
  api: Pick<JarvisApi, "resolveProject" | "history">,
  input: HistoryCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const events = await api.history(projectId, input.featureId);
  renderLines(writer, formatHistory(events));
}
