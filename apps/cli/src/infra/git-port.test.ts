import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConflictError } from "@jarvis/core";
import { createGitPort } from "./git-port.js";

const fixtureRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.tmp-git-tests",
);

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

function initRepo(): string {
  fs.mkdirSync(fixtureRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(fixtureRoot, "repo-"));
  git(dir, ["init", "--template=", "-b", "main"]);
  git(dir, ["config", "user.name", "Jarvis Test"]);
  git(dir, ["config", "user.email", "jarvis@test.local"]);
  // Avoid template hooks that may be blocked in restricted environments.
  git(dir, ["config", "core.hooksPath", "/dev/null"]);
  fs.writeFileSync(path.join(dir, "README.md"), "# test\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "initial"]);
  return dir;
}

describe("createGitPort", () => {
  let repoPath: string;
  let worktreePath: string;
  const gitPort = createGitPort();

  beforeEach(() => {
    repoPath = initRepo();
    worktreePath = path.join(
      fixtureRoot,
      `wt-${path.basename(repoPath)}`,
    );
  });

  afterEach(() => {
    if (repoPath && worktreePath && fs.existsSync(worktreePath)) {
      try {
        git(repoPath, ["worktree", "remove", "--force", worktreePath]);
      } catch {
        // best-effort cleanup
      }
    }
    if (worktreePath) {
      fs.rmSync(worktreePath, { recursive: true, force: true });
    }
    if (repoPath) {
      fs.rmSync(repoPath, { recursive: true, force: true });
    }
  });

  it("creates a feature branch with ownership marker and a worktree", async () => {
    const branchName = "feature/TCG-100-inventory";

    const branch = await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });

    expect(branch).toEqual({ branchName, created: true });
    expect(git(repoPath, ["rev-parse", "--verify", branchName])).toBeTruthy();

    const marker = git(repoPath, ["show", `${branchName}:.jarvis/feature.json`]);
    expect(JSON.parse(marker)).toEqual({
      featureId: "TCG-100",
      projectId: "proj_test",
    });

    const wt = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath,
    });

    expect(wt).toEqual({ worktreePath, created: true });
    expect(fs.existsSync(path.join(worktreePath, ".jarvis", "feature.json"))).toBe(
      true,
    );

    const again = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath,
    });
    expect(again).toEqual({ worktreePath, created: false });
  });

  it("adopts an existing marked branch without resetting", async () => {
    const branchName = "feature/TCG-100-inventory";

    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });

    // diverge tip from base by committing on the feature branch via temp worktree
    const tipBefore = git(repoPath, ["rev-parse", branchName]);
    const tmp = fs.mkdtempSync(path.join(fixtureRoot, "diverge-"));
    try {
      git(repoPath, ["worktree", "add", tmp, branchName]);
      fs.writeFileSync(path.join(tmp, "extra.txt"), "extra\n");
      git(tmp, ["add", "extra.txt"]);
      git(tmp, ["commit", "-m", "diverge"]);
    } finally {
      try {
        git(repoPath, ["worktree", "remove", "--force", tmp]);
      } catch {
        // ignore
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    const tipAfterDiverge = git(repoPath, ["rev-parse", branchName]);
    expect(tipAfterDiverge).not.toBe(tipBefore);
    expect(tipAfterDiverge).not.toBe(git(repoPath, ["rev-parse", "main"]));

    const result = await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });

    expect(result).toEqual({ branchName, created: false });
    expect(git(repoPath, ["rev-parse", branchName])).toBe(tipAfterDiverge);
  });

  it("refuses to adopt an unmarked foreign branch", async () => {
    const branchName = "feature/TCG-200-foreign";
    git(repoPath, ["branch", branchName, "main"]);

    await expect(
      gitPort.ensureFeatureBranch({
        repoPath,
        branchName,
        baseBranch: "main",
        projectId: "proj_test",
        featureId: "TCG-200",
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // tip unchanged (still equals main; never reset / rewritten)
    expect(git(repoPath, ["rev-parse", branchName])).toBe(
      git(repoPath, ["rev-parse", "main"]),
    );
  });

  it("refuses to adopt a branch marked for a different feature", async () => {
    const branchName = "feature/shared-name";

    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });

    await expect(
      gitPort.ensureFeatureBranch({
        repoPath,
        branchName,
        baseBranch: "main",
        projectId: "proj_test",
        featureId: "TCG-999",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("ensureUpstream returns soft failure without force-push", async () => {
    const branchName = "feature/TCG-100-inventory";
    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });

    const result = await gitPort.ensureUpstream({
      repoPath,
      branchName,
      remote: "origin",
    });

    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.reason).toMatch(/push|remote|upstream/i);
      expect(result.detail.length).toBeGreaterThan(0);
    }
  });
});
