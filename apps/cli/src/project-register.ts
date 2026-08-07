import fs from "node:fs";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  NotFoundError,
  ValidationError,
  type PersistencePort,
  type ProjectRecord,
} from "@jarvis/core";

export type RegisterProjectDeps = {
  persistence: PersistencePort;
  projectsRoot: string;
  home: string;
};

export type RegisterProjectInput = {
  projectId: string;
  workspacePath?: string;
  setDefault?: boolean;
};

function readWorkspaceProjectConfig(workspacePath: string): {
  repoPath: string;
  defaultAgent: string;
  defaultModel: string;
  name?: string;
} {
  const configPath = path.join(workspacePath, "config.toml");
  if (!fs.existsSync(configPath)) {
    throw new NotFoundError(
      `Project workspace config not found: ${configPath}`,
    );
  }
  const parsed = parseToml(fs.readFileSync(configPath, "utf8")) as Record<
    string,
    unknown
  >;
  const repoPath =
    typeof parsed.repoPath === "string" ? parsed.repoPath.trim() : "";
  const defaultAgent =
    typeof parsed.defaultAgent === "string" ? parsed.defaultAgent.trim() : "";
  const defaultModel =
    typeof parsed.defaultModel === "string" ? parsed.defaultModel.trim() : "";
  if (!repoPath || !defaultAgent || !defaultModel) {
    throw new ValidationError(
      `Project config at ${configPath} must set repoPath, defaultAgent, and defaultModel`,
    );
  }
  const name =
    typeof parsed.name === "string" && parsed.name.trim().length > 0
      ? parsed.name.trim()
      : undefined;
  return { repoPath, defaultAgent, defaultModel, name };
}

function writeDefaultProject(home: string, projectId: string): void {
  const configPath = path.join(home, "config.toml");
  let existing: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    try {
      existing = parseToml(fs.readFileSync(configPath, "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      existing = {};
    }
  }
  existing.default_project = projectId;
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(configPath, `${stringifyToml(existing)}\n`);
}

export async function registerProject(
  deps: RegisterProjectDeps,
  input: RegisterProjectInput,
): Promise<ProjectRecord> {
  const projectId = input.projectId.trim();
  if (!projectId) {
    throw new ValidationError("projectId is required");
  }

  const workspacePath = path.resolve(
    input.workspacePath?.trim() || path.join(deps.projectsRoot, projectId),
  );
  const cfg = readWorkspaceProjectConfig(workspacePath);

  const project = await deps.persistence.projects.upsert({
    id: projectId,
    name: cfg.name ?? projectId,
    workspacePath,
    repoPath: path.resolve(cfg.repoPath),
    defaultAgent: cfg.defaultAgent,
    defaultModel: cfg.defaultModel,
  });

  if (input.setDefault) {
    writeDefaultProject(deps.home, projectId);
  }

  return project;
}

export function missingProjectMessage(projectId: string): string {
  return `Project not found: ${projectId}. Register it with: jarvis project register ${projectId}`;
}
