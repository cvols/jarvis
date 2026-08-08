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

function attachBareRemote(repoPath: string): string {
  const bare = fs.mkdtempSync(path.join(fixtureRoot, "bare-"));
  git(bare, ["init", "--template=", "--bare", "-b", "main"]);
  git(repoPath, ["remote", "add", "origin", bare]);
  git(repoPath, ["push", "-u", "origin", "main"]);
  return bare;
}

function cloneFromBare(bare: string): string {
  const dir = path.join(fixtureRoot, `clone-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  git(fixtureRoot, ["clone", bare, dir]);
  git(dir, ["config", "user.name", "Jarvis Test"]);
  git(dir, ["config", "user.email", "jarvis@test.local"]);
  git(dir, ["config", "core.hooksPath", "/dev/null"]);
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

    const canonicalWt = fs.realpathSync(worktreePath);
    expect(wt).toEqual({ worktreePath: canonicalWt, created: true });
    expect(fs.existsSync(path.join(worktreePath, ".jarvis", "feature.json"))).toBe(
      true,
    );

    const again = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath,
    });
    expect(again).toEqual({ worktreePath: canonicalWt, created: false });
  });

  it("reuses a worktree when the requested path is a symlink to the registered path", async () => {
    const branchName = "feature/TCG-symlink";
    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-SYMLINK",
    });

    const realParent = fs.mkdtempSync(path.join(fixtureRoot, "real-parent-"));
    const linkParent = path.join(fixtureRoot, `link-parent-${path.basename(repoPath)}`);
    fs.symlinkSync(realParent, linkParent);

    const viaSymlink = path.join(linkParent, "TCG-SYMLINK");
    const first = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath: viaSymlink,
    });
    expect(first.created).toBe(true);

    // Second call with the symlink path must adopt, not throw orphan ConflictError.
    const second = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath: viaSymlink,
    });
    expect(second).toEqual({ worktreePath: first.worktreePath, created: false });

    // Cleanup symlink parent for afterEach (worktree remove uses real path).
    worktreePath = first.worktreePath;
    fs.rmSync(linkParent, { force: true });
  });

  it("heals an orphan directory that is not a registered git worktree", async () => {
    const branchName = "feature/TCG-orphan";
    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-ORPHAN",
    });

    fs.mkdirSync(worktreePath, { recursive: true });
    fs.writeFileSync(path.join(worktreePath, "stale.txt"), "orphan\n");

    const wt = await gitPort.ensureWorktree({
      repoPath,
      branchName,
      worktreePath,
    });

    expect(wt.created).toBe(true);
    expect(fs.existsSync(path.join(worktreePath, "stale.txt"))).toBe(false);
    expect(fs.existsSync(path.join(worktreePath, ".jarvis", "feature.json"))).toBe(
      true,
    );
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

  it("refreshBaseBranch fast-forwards a behind local base", async () => {
    const remote = attachBareRemote(repoPath);
    const ahead = cloneFromBare(remote);
    try {
      fs.writeFileSync(path.join(ahead, "remote-only.txt"), "from remote\n");
      git(ahead, ["add", "remote-only.txt"]);
      git(ahead, ["commit", "-m", "remote advance"]);
      git(ahead, ["push", "origin", "main"]);
    } finally {
      fs.rmSync(ahead, { recursive: true, force: true });
    }

    const before = git(repoPath, ["rev-parse", "main"]);
    const remoteTip = git(repoPath, ["ls-remote", "origin", "refs/heads/main"])
      .split(/\s+/)[0];
    expect(remoteTip).toBeTruthy();
    expect(before).not.toBe(remoteTip);

    const result = await gitPort.refreshBaseBranch({
      repoPath,
      baseBranch: "main",
      remote: "origin",
    });

    expect(result.baseSha).toBe(remoteTip);
    expect(git(repoPath, ["rev-parse", "main"])).toBe(remoteTip);
    expect(fs.existsSync(path.join(repoPath, "remote-only.txt"))).toBe(true);
  });

  it("refreshBaseBranch fails when local base worktree is dirty", async () => {
    attachBareRemote(repoPath);
    fs.writeFileSync(path.join(repoPath, "dirty.txt"), "uncommitted\n");

    await expect(
      gitPort.refreshBaseBranch({
        repoPath,
        baseBranch: "main",
        remote: "origin",
      }),
    ).rejects.toThrow(/uncommitted|dirty/i);

    // Never discarded local work
    expect(fs.existsSync(path.join(repoPath, "dirty.txt"))).toBe(true);
  });

  it("refreshBaseBranch fails when local base has diverged", async () => {
    const remote = attachBareRemote(repoPath);
    const ahead = cloneFromBare(remote);
    try {
      fs.writeFileSync(path.join(ahead, "remote-diverge.txt"), "remote\n");
      git(ahead, ["add", "remote-diverge.txt"]);
      git(ahead, ["commit", "-m", "remote diverge"]);
      git(ahead, ["push", "origin", "main"]);
    } finally {
      fs.rmSync(ahead, { recursive: true, force: true });
    }

    fs.writeFileSync(path.join(repoPath, "local-diverge.txt"), "local\n");
    git(repoPath, ["add", "local-diverge.txt"]);
    git(repoPath, ["commit", "-m", "local diverge"]);

    await expect(
      gitPort.refreshBaseBranch({
        repoPath,
        baseBranch: "main",
        remote: "origin",
      }),
    ).rejects.toThrow(/diverg|fast-forward/i);
  });

  it("creates a feature branch from the exact baseSha", async () => {
    attachBareRemote(repoPath);
    const tip = git(repoPath, ["rev-parse", "main"]);
    const branchName = "feature/TCG-300-from-sha";

    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName,
      baseBranch: "main",
      baseSha: tip,
      projectId: "proj_test",
      featureId: "TCG-300",
    });

    const parent = git(repoPath, [
      "rev-parse",
      `${branchName}^`,
    ]);
    // Marker commit is on top of baseSha
    expect(parent).toBe(tip);
  });

  it("gives two features distinct worktrees", async () => {
    const branchA = "feature/TCG-100-a";
    const branchB = "feature/TCG-200-b";
    const wtA = path.join(fixtureRoot, `wt-a-${path.basename(repoPath)}`);
    const wtB = path.join(fixtureRoot, `wt-b-${path.basename(repoPath)}`);

    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName: branchA,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-100",
    });
    await gitPort.ensureFeatureBranch({
      repoPath,
      branchName: branchB,
      baseBranch: "main",
      projectId: "proj_test",
      featureId: "TCG-200",
    });

    const a = await gitPort.ensureWorktree({
      repoPath,
      branchName: branchA,
      worktreePath: wtA,
    });
    const b = await gitPort.ensureWorktree({
      repoPath,
      branchName: branchB,
      worktreePath: wtB,
    });

    expect(a.worktreePath).not.toBe(b.worktreePath);
    expect(path.resolve(a.worktreePath)).not.toBe(path.resolve(b.worktreePath));

    try {
      git(repoPath, ["worktree", "remove", "--force", wtA]);
    } catch {
      // ignore
    }
    try {
      git(repoPath, ["worktree", "remove", "--force", wtB]);
    } catch {
      // ignore
    }
    fs.rmSync(wtA, { recursive: true, force: true });
    fs.rmSync(wtB, { recursive: true, force: true });
  });
});
