/**
 * V0 gate: full lifecycle with FakeAgent + real temp git + sqlite + FS workspace.
 * No Cursor / GitHub credentials required.
 */
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  answerDecision,
  completeFeature,
  createFakeAgentAdapter,
  createFakeGitHubPort,
  deriveFeatureBranchName,
  requestDecision,
  resumeFeatureExecution,
  startFeatureExecution,
  type ClockPort,
  type GitHubPort,
  type IdPort,
  type OrchestratorDeps,
  type PersistencePort,
} from "@jarvis/core";
import {
  createFsProjectWorkspace,
  createSqlitePersistence,
} from "@jarvis/persistence";
import { createGitHubPort } from "../infra/github-port.js";
import { createGitPort } from "../infra/git-port.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

const FIXTURE_WORKSPACE = path.join(
  REPO_ROOT,
  "fixtures/project-workspace/reliq",
);

const TMP_ROOT = path.join(REPO_ROOT, ".tmp-v0-integration");

const GITHUB_PORT_SRC = path.join(
  REPO_ROOT,
  "packages/core/src/ports/github.ts",
);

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

function attachLocalBareRemote(repoPath: string, root: string): string {
  const bare = fs.mkdtempSync(path.join(root, "bare-"));
  git(bare, ["init", "--template=", "--bare", "-b", "dev"]);
  git(repoPath, ["remote", "add", "origin", bare]);
  git(repoPath, ["push", "-u", "origin", "dev"]);
  return bare;
}

type World = {
  root: string;
  workspacePath: string;
  repoPath: string;
  worktreeRoot: string;
  persistence: PersistencePort;
  github: ReturnType<typeof createFakeGitHubPort>;
  decisionDeps: {
    persistence: PersistencePort;
    workspace: ReturnType<typeof createFsProjectWorkspace>;
    clock: ClockPort;
    ids: IdPort;
  };
  baseDeps: Omit<OrchestratorDeps, "agent">;
};

async function seedWorld(opts?: { withRemote?: boolean }): Promise<World> {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, "run-"));
  const workspacePath = path.join(root, "workspace");
  copyDir(FIXTURE_WORKSPACE, workspacePath);

  const repoPath = initRepo(root);
  // refreshBaseBranch requires a configured remote; always attach local bare.
  attachLocalBareRemote(repoPath, root);
  void opts;

  const worktreeRoot = path.join(root, "worktrees");
  fs.mkdirSync(worktreeRoot, { recursive: true });

  const dbPath = path.join(root, "state.sqlite");
  const persistence = createSqlitePersistence(dbPath);
  const workspace = createFsProjectWorkspace();
  const clock: ClockPort = { nowMs: () => Date.now() };
  const ids: IdPort = { createId: () => `id_${randomUUID()}` };
  const gitPort = createGitPort();
  const github = createFakeGitHubPort();

  await persistence.projects.upsert({
    id: PROJECT_ID,
    name: "Reliq",
    workspacePath,
    repoPath,
    defaultAgent: "fake",
    defaultModel: "fake-model",
  });
  await persistence.features.upsert({
    id: FEATURE_ID,
    projectId: PROJECT_ID,
    status: "ready",
  });

  const decisionDeps = { persistence, workspace, clock, ids };
  const baseDeps: Omit<OrchestratorDeps, "agent"> = {
    persistence,
    workspace,
    git: gitPort,
    github,
    clock,
    ids,
    worktreeRoot,
    baseBranch: "dev",
    getPid: () => process.pid,
  };

  return {
    root,
    workspacePath,
    repoPath,
    worktreeRoot,
    persistence,
    github,
    decisionDeps,
    baseDeps,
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

function orchestratorApiSurface() {
  return {
    startFeatureExecution,
    resumeFeatureExecution,
    completeFeature,
    answerDecision,
    requestDecision,
  };
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 1000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("waitUntil timed out");
}

function githubPortMethodNamesFromSource(src: string): string[] {
  const match = src.match(/export interface GitHubPort\s*\{([\s\S]*?)\n\}/);
  if (!match) {
    throw new Error("GitHubPort interface not found in github.ts");
  }
  return [...match[1].matchAll(/^\s+(\w+)\(/gm)].map((m) => m[1]!);
}

function githubPortCallableKeys(port: GitHubPort): string[] {
  return Object.keys(port).filter(
    (key) => typeof (port as Record<string, unknown>)[key] === "function",
  );
}

const BANNED_MERGE_METHODS = ["merge", "mergeToMain", "mergeFeatureToMain"];

function assertNoMergeMethods(methodNames: readonly string[]): void {
  for (const name of methodNames) {
    expect(name.toLowerCase()).not.toMatch(/merge/);
  }
  for (const banned of BANNED_MERGE_METHODS) {
    expect(methodNames).not.toContain(banned);
  }
}

function assertGitHubPortHasNoMergePath(): void {
  const githubSrc = fs.readFileSync(GITHUB_PORT_SRC, "utf8");
  expect(githubSrc).not.toMatch(/merge/i);

  const interfaceMethods = githubPortMethodNamesFromSource(githubSrc);
  expect(interfaceMethods.length).toBeGreaterThan(0);
  assertNoMergeMethods(interfaceMethods);
  assertNoMergeMethods(githubPortCallableKeys(createFakeGitHubPort()));
  assertNoMergeMethods(githubPortCallableKeys(createGitHubPort()));

  const api = orchestratorApiSurface();
  assertNoMergeMethods(Object.keys(api));
  expect(api).not.toHaveProperty("merge");
  expect(api).not.toHaveProperty("mergeToMain");
  expect(api).not.toHaveProperty("mergeFeatureToMain");
}

describe("V0 lifecycle integration (fake agent)", () => {
  let world: World | undefined;

  afterEach(() => {
    cleanupWorld(world);
    world = undefined;
  });

  it("runs approved → start → ask → answer → resume → complete without merge path", async () => {
    world = await seedWorld();
    const { persistence, decisionDeps, baseDeps, repoPath, workspacePath } =
      world;

    let sawRunning = false;
    let releaseResume!: () => void;
    const resumeGate = new Promise<void>((resolve) => {
      releaseResume = resolve;
    });

    const agent = createFakeAgentAdapter({
      sessionRef: "fake-session-1",
      async *startEvents(input) {
        yield { type: "execution_started" };
        await requestDecision(decisionDeps, {
          projectId: input.callbackContext.projectId,
          featureId: input.callbackContext.featureId,
          executionId: input.callbackContext.executionId,
          token: input.callbackContext.token,
          type: "product",
          question: "Max inventory slots?",
          options: ["20", "40"],
        });
      },
      async *resumeEvents(input) {
        yield { type: "execution_started" };
        sawRunning = true;
        await resumeGate;
        yield {
          type: "progress",
          message: `Applying answer: ${input.answer.answer}`,
        };
        yield {
          type: "execution_completed",
          summary: "fake agent resumed and completed",
        };
      },
    });

    const deps: OrchestratorDeps = { ...baseDeps, agent };

    const started = await startFeatureExecution(deps, {
      projectId: PROJECT_ID,
      featureId: FEATURE_ID,
    });

    expect(started.feature.status).toBe("needs_decision");
    expect(started.execution.status).toBe("blocked_on_decision");
    expect(started.execution.adapterSessionRef).toBe("fake-session-1");

    const branchName = deriveFeatureBranchName(
      FEATURE_ID,
      "Player inventory capacity",
    );
    expect(started.feature.branchName).toBe(branchName);
    expect(git(repoPath, ["rev-parse", "--verify", branchName])).toBeTruthy();
    expect(started.feature.worktreePath).toBeTruthy();
    expect(fs.existsSync(started.feature.worktreePath!)).toBe(true);
    expect(
      fs.existsSync(
        path.join(started.feature.worktreePath!, ".jarvis", "feature.json"),
      ),
    ).toBe(true);
    expect(started.execution.baseBranch).toBe("dev");
    expect(started.execution.baseSha).toMatch(/^[0-9a-f]{40}$/);

    // Remote present → upstream succeeds → GitHub soft-skips (fake default)
    expect(world.github.calls).toHaveLength(1);
    expect(world.github.calls[0]?.method).toBe("ensureDraftFeaturePr");
    expect(world.github.calls[0]?.input.baseBranch).toBe("dev");
    expect(started.feature.githubPrNumber).toBeNull();

    const answered = await answerDecision(decisionDeps, {
      projectId: PROJECT_ID,
      featureId: FEATURE_ID,
      answer: "40",
    });
    expect(answered.decision.status).toBe("answered");
    expect(answered.decision.workspacePath).toBeTruthy();

    const durableAbs = path.join(
      workspacePath,
      answered.decision.workspacePath!,
    );
    expect(fs.existsSync(durableAbs)).toBe(true);
    expect(fs.readFileSync(durableAbs, "utf8")).toContain("40");

    const afterAnswerFeature = await persistence.features.getById(
      PROJECT_ID,
      FEATURE_ID,
    );
    const afterAnswerExec =
      await persistence.executions.getNonTerminalByFeature(
        PROJECT_ID,
        FEATURE_ID,
      );
    expect(afterAnswerFeature?.status).toBe("needs_decision");
    expect(afterAnswerExec?.status).toBe("blocked_on_decision");
    expect(afterAnswerExec?.id).toBe(started.execution.id);

    const resumedPromise = resumeFeatureExecution(deps, {
      projectId: PROJECT_ID,
      featureId: FEATURE_ID,
    });

    await waitUntil(() => sawRunning);
    const midFeature = await persistence.features.getById(
      PROJECT_ID,
      FEATURE_ID,
    );
    const midExec = await persistence.executions.getNonTerminalByFeature(
      PROJECT_ID,
      FEATURE_ID,
    );
    expect(midFeature?.status).toBe("running");
    expect(midExec?.status).toBe("running");

    releaseResume();
    const resumed = await resumedPromise;
    expect(resumed.execution.id).toBe(started.execution.id);
    expect(resumed.execution.adapterSessionRef).toBe("fake-session-1");
    expect(resumed.execution.status).toBe("completed");
    expect(resumed.feature.status).toBe("awaiting_human_review");

    const completed = await completeFeature(deps, {
      projectId: PROJECT_ID,
      featureId: FEATURE_ID,
    });
    expect(completed.feature.status).toBe("complete");
    const finalExecution = await persistence.executions.getById(
      started.execution.id,
    );
    expect(finalExecution?.status).toBe("completed");

    assertGitHubPortHasNoMergePath();
  });

  it("continues when GitHub soft-skips after successful upstream", async () => {
    world = await seedWorld();
    const { github, baseDeps } = world;

    const agent = createFakeAgentAdapter({
      async *startEvents() {
        yield { type: "execution_started" };
        yield { type: "execution_completed", summary: "done without ask" };
      },
    });

    const result = await startFeatureExecution(
      { ...baseDeps, agent },
      { projectId: PROJECT_ID, featureId: FEATURE_ID },
    );

    expect(github.calls).toHaveLength(1);
    expect(github.calls[0]?.method).toBe("ensureDraftFeaturePr");
    // FakeGitHubPort returns skipped by default (no credentials)
    expect(result.feature.githubPrNumber).toBeNull();
    expect(result.feature.githubPrUrl).toBeNull();
    expect(result.feature.status).toBe("awaiting_human_review");
    expect(result.execution.status).toBe("completed");
  });

  it("FakeGitHubPort skipped path is the default without credentials", async () => {
    const github = createFakeGitHubPort();
    const result = await github.ensureDraftFeaturePr({
      repoPath: "/tmp/repo",
      branchName: "feature/x",
      baseBranch: "dev",
      title: "t",
      body: "b",
    });
    expect(result).toEqual({
      status: "skipped",
      reason: "unauthenticated",
      detail: "fake github skips by default",
    });
  });
});
