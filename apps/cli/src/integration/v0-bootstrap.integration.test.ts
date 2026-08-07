/**
 * Clean-state gate: empty SQLite → project register → start
 * without manual features.upsert. FakeAgent + real temp git.
 */
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFakeAgentAdapter,
  createFakeGitHubPort,
  type ClockPort,
  type IdPort,
} from "@jarvis/core";
import {
  createFsProjectWorkspace,
  createSqlitePersistence,
} from "@jarvis/persistence";
import { createJarvisApi } from "../api.js";
import { createGitPort } from "../infra/git-port.js";
import { createProcessLivenessPort } from "../infra/process-liveness.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

const FIXTURE_WORKSPACE = path.join(
  REPO_ROOT,
  "fixtures/project-workspace/reliq",
);

const TMP_ROOT = path.join(REPO_ROOT, ".tmp-v0-bootstrap");

const PROJECT_ID = "reliq";
const FEATURE_ID = "TCG-200";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Jarvis Test",
      GIT_AUTHOR_EMAIL: "jarvis@test.local",
      GIT_COMMITTER_NAME: "Jarvis Test",
      GIT_COMMITTER_EMAIL: "jarvis@test.local",
    },
  }).trim();
}

function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

function initRepo(root: string): string {
  const dir = fs.mkdtempSync(path.join(root, "repo-"));
  git(dir, ["init", "--template=", "-b", "dev"]);
  git(dir, ["config", "user.name", "Jarvis Test"]);
  git(dir, ["config", "user.email", "jarvis@test.local"]);
  git(dir, ["config", "core.hooksPath", "/dev/null"]);
  fs.writeFileSync(path.join(dir, "README.md"), "# reliq\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "initial"]);
  return dir;
}

function attachLocalBareRemote(repoPath: string, root: string): void {
  const bare = fs.mkdtempSync(path.join(root, "bare-"));
  git(bare, ["init", "--template=", "--bare", "-b", "dev"]);
  git(repoPath, ["remote", "add", "origin", bare]);
  git(repoPath, ["push", "-u", "origin", "dev"]);
}

type World = {
  root: string;
  home: string;
  workspacePath: string;
  repoPath: string;
  worktreeRoot: string;
  persistence: ReturnType<typeof createSqlitePersistence>;
  api: ReturnType<typeof createJarvisApi>;
};

async function seedCleanWorld(): Promise<World> {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, "run-"));
  const home = path.join(root, "jarvis-home");
  const projectsRoot = path.join(home, "projects");
  const worktreeRoot = path.join(home, "worktrees");
  fs.mkdirSync(projectsRoot, { recursive: true });
  fs.mkdirSync(worktreeRoot, { recursive: true });

  const workspacePath = path.join(projectsRoot, PROJECT_ID);
  copyDir(FIXTURE_WORKSPACE, workspacePath);

  const repoPath = initRepo(root);
  attachLocalBareRemote(repoPath, root);

  // Point workspace config at the temp repo (fixture uses /tmp/reliq-repo).
  fs.writeFileSync(
    path.join(workspacePath, "config.toml"),
    [
      `repoPath = ${JSON.stringify(repoPath)}`,
      'defaultBranch = "dev"',
      'defaultAgent = "fake"',
      'defaultModel = "fake-model"',
      'githubRemote = "origin"',
      'githubRepo = "example/reliq"',
      "",
    ].join("\n"),
  );

  const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
  const workspace = createFsProjectWorkspace();
  const clock: ClockPort = { nowMs: () => Date.now() };
  const ids: IdPort = { createId: () => `id_${randomUUID()}` };
  const agent = createFakeAgentAdapter({
    async *startEvents() {
      yield { type: "execution_started" };
      yield { type: "execution_completed", summary: "bootstrap start done" };
    },
  });

  const api = createJarvisApi({
    persistence,
    workspace,
    agent,
    git: createGitPort(),
    github: createFakeGitHubPort(),
    clock,
    ids,
    liveness: createProcessLivenessPort(),
    worktreeRoot,
    projectsRoot,
    home,
    writer: { writeLine: () => undefined },
    skipReconcile: true,
  });

  return {
    root,
    home,
    workspacePath,
    repoPath,
    worktreeRoot,
    persistence,
    api,
  };
}

function cleanupWorld(world: World | undefined): void {
  if (!world) return;
  const featureWorktree = path.join(
    world.worktreeRoot,
    PROJECT_ID,
    FEATURE_ID,
  );
  if (fs.existsSync(featureWorktree)) {
    try {
      git(world.repoPath, ["worktree", "remove", "--force", featureWorktree]);
    } catch {
      // best-effort
    }
  }
  fs.rmSync(world.root, { recursive: true, force: true });
}

describe("V0 bootstrap integration (register → start)", () => {
  let world: World | undefined;

  afterEach(() => {
    cleanupWorld(world);
    world = undefined;
  });

  it("register → start works with empty SQLite and no manual feature upsert", async () => {
    world = await seedCleanWorld();
    const { api, persistence } = world;

    // Empty operational state: project and feature rows absent
    expect(await persistence.projects.getById(PROJECT_ID)).toBeNull();
    expect(
      await persistence.features.getById(PROJECT_ID, FEATURE_ID),
    ).toBeNull();

    await api.registerProject({ projectId: PROJECT_ID });
    expect(await persistence.projects.getById(PROJECT_ID)).not.toBeNull();
    // Still no feature row - start must bootstrap it
    expect(
      await persistence.features.getById(PROJECT_ID, FEATURE_ID),
    ).toBeNull();

    const result = await api.start(PROJECT_ID, FEATURE_ID);

    expect(result.execution.baseBranch).toBe("dev");
    expect(result.execution.baseSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.execution.specVersion).toBe(1);
    expect(result.execution.status).toBe("completed");
    expect(result.feature.status).toBe("awaiting_human_review");

    const feature = await persistence.features.getById(PROJECT_ID, FEATURE_ID);
    expect(feature).not.toBeNull();
    expect(feature?.status).toBe("awaiting_human_review");
    expect(feature?.observedSpecVersion).toBe(1);
  });
});
