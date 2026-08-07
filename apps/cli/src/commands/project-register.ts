import type { JarvisApi } from "../api.js";
import { renderLines, type RenderWriter } from "../render.js";

export type ProjectRegisterCommandInput = {
  projectId: string;
  workspace?: string;
  setDefault?: boolean;
};

export async function runProjectRegister(
  api: Pick<JarvisApi, "registerProject">,
  input: ProjectRegisterCommandInput,
  writer: RenderWriter,
): Promise<void> {
  const project = await api.registerProject({
    projectId: input.projectId,
    workspacePath: input.workspace,
    setDefault: input.setDefault,
  });
  const lines = [
    `Registered project ${project.id}`,
    `  name: ${project.name}`,
    `  workspace: ${project.workspacePath}`,
    `  repo: ${project.repoPath}`,
    `  agent: ${project.defaultAgent}`,
    `  model: ${project.defaultModel}`,
  ];
  if (input.setDefault) {
    lines.push(`  default_project: set`);
  }
  renderLines(writer, lines);
}
