import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSqlitePersistence } from "@jarvis/persistence";
import { registerProject } from "./project-register.js";

const tempDirs: string[] = [];

function makeHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-reg-"));
  tempDirs.push(home);
  return home;
}

function writeWorkspaceConfig(
  workspacePath: string,
  lines: string[],
): void {
  fs.mkdirSync(workspacePath, { recursive: true });
  fs.writeFileSync(path.join(workspacePath, "config.toml"), lines.join("\n"));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("registerProject", () => {
  it("upserts from projectsRoot/<id> config.toml by default", async () => {
    const home = makeHome();
    const projectsRoot = path.join(home, "projects");
    const workspacePath = path.join(projectsRoot, "reliq");
    writeWorkspaceConfig(workspacePath, [
      'repoPath = "/tmp/reliq-repo"',
      'defaultBranch = "dev"',
      'defaultAgent = "cursor"',
      'defaultModel = "grok-4.5-fast"',
      "",
    ]);

    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
    const project = await registerProject(
      { persistence, projectsRoot, home },
      { projectId: "reliq" },
    );

    expect(project.id).toBe("reliq");
    expect(project.name).toBe("reliq");
    expect(project.workspacePath).toBe(workspacePath);
    expect(project.repoPath).toBe("/tmp/reliq-repo");
    expect(project.defaultAgent).toBe("cursor");
    expect(project.defaultModel).toBe("grok-4.5-fast");
    expect(await persistence.projects.getById("reliq")).toEqual(project);
  });

  it("fails clearly when workspace config.toml is missing", async () => {
    const home = makeHome();
    const projectsRoot = path.join(home, "projects");
    fs.mkdirSync(projectsRoot, { recursive: true });
    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));

    await expect(
      registerProject(
        { persistence, projectsRoot, home },
        { projectId: "missing" },
      ),
    ).rejects.toThrow(/config\.toml|not found/i);
  });

  it("accepts explicit workspace override outside projectsRoot", async () => {
    const home = makeHome();
    const projectsRoot = path.join(home, "projects");
    fs.mkdirSync(projectsRoot, { recursive: true });
    const workspacePath = path.join(home, "elsewhere", "reliq-ws");
    writeWorkspaceConfig(workspacePath, [
      'name = "Reliq Product"',
      'repoPath = "/tmp/reliq-repo"',
      'defaultAgent = "cursor"',
      'defaultModel = "grok-4.5-fast"',
      "",
    ]);

    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
    const project = await registerProject(
      { persistence, projectsRoot, home },
      { projectId: "reliq", workspacePath },
    );

    expect(project.workspacePath).toBe(path.resolve(workspacePath));
    expect(project.name).toBe("Reliq Product");
    expect(project.repoPath).toBe("/tmp/reliq-repo");
  });

  it("writes default_project when setDefault is true", async () => {
    const home = makeHome();
    const projectsRoot = path.join(home, "projects");
    const workspacePath = path.join(projectsRoot, "reliq");
    writeWorkspaceConfig(workspacePath, [
      'repoPath = "/tmp/reliq-repo"',
      'defaultAgent = "cursor"',
      'defaultModel = "grok-4.5-fast"',
      "",
    ]);
    fs.writeFileSync(
      path.join(home, "config.toml"),
      'worktree_root = "~/.jarvis/worktrees"\n',
    );

    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
    await registerProject(
      { persistence, projectsRoot, home },
      { projectId: "reliq", setDefault: true },
    );

    const raw = fs.readFileSync(path.join(home, "config.toml"), "utf8");
    expect(raw).toMatch(/default_project\s*=\s*"reliq"/);
    expect(raw).toMatch(/worktree_root/);
  });

  it("rejects incomplete workspace config", async () => {
    const home = makeHome();
    const projectsRoot = path.join(home, "projects");
    const workspacePath = path.join(projectsRoot, "reliq");
    writeWorkspaceConfig(workspacePath, ['repoPath = "/tmp/reliq-repo"', ""]);

    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
    await expect(
      registerProject(
        { persistence, projectsRoot, home },
        { projectId: "reliq" },
      ),
    ).rejects.toThrow(/repoPath|defaultAgent|defaultModel/i);
  });
});
