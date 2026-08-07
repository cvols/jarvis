import type { JarvisApi } from "../api.js";
import {
  formatProjectStatus,
  renderLines,
  type RenderWriter,
} from "../render.js";

export type StatusCommandInput = {
  project?: string;
};

export async function runStatus(
  api: Pick<JarvisApi, "resolveProject" | "status">,
  input: StatusCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const projectId = api.resolveProject(input.project);
  const view = await api.status(projectId);
  renderLines(writer, formatProjectStatus(view));
}
