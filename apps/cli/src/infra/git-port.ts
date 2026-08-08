import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  ConflictError,
  type EnsureFeatureBranchInput,
  type EnsureFeatureBranchResult,
  type EnsureUpstreamInput,
  type EnsureUpstreamResult,
  type EnsureWorktreeInput,
  type EnsureWorktreeResult,
  type GitPort,
  type RefreshBaseBranchInput,
  type RefreshBaseBranchResult,
} from "@jarvis/core";

const execFileAsync = promisify(execFile);

const MARKER_PATH = ".jarvis/feature.json";

type FeatureMarker = {
  featureId: string;
  projectId: string;
};

type GitRunResult = {
  stdout: string;
  stderr: string;
  code: number;
};

async function runGit(
  cwd: string,
  args: string[],
  options?: { allowFailure?: boolean },
): Promise<GitRunResult> {
  try {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? "Jarvis",
        GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? "jarvis@local",
        GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? "Jarvis",
        GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? "jarvis@local",
      },
      maxBuffer: 10 * 1024 * 1024,
    });
    return {
      stdout: stdout.toString(),
      stderr: stderr.toString(),
      code: 0,
    };
  } catch (error) {
    const err = error as {
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      code?: number;
      message?: string;
    };
    const result: GitRunResult = {
      stdout: err.stdout?.toString() ?? "",
      stderr: err.stderr?.toString() ?? err.message ?? String(error),
      code: typeof err.code === "number" ? err.code : 1,
    };
    if (options?.allowFailure) {
      return result;
    }
    throw new Error(
      `git ${args.join(" ")} failed (cwd=${cwd}): ${result.stderr || result.stdout}`,
    );
  }
}

async function branchExists(repoPath: string, branchName: string): Promise<boolean> {
  const result = await runGit(
    repoPath,
    ["rev-parse", "--verify", "--quiet", `refs/heads/${branchName}`],
    { allowFailure: true },
  );
  return result.code === 0;
}

async function readMarkerOnBranch(
  repoPath: string,
  branchName: string,
): Promise<FeatureMarker | null> {
  const result = await runGit(
    repoPath,
    ["show", `${branchName}:${MARKER_PATH}`],
    { allowFailure: true },
  );
  if (result.code !== 0) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "featureId" in parsed &&
      "projectId" in parsed &&
      typeof (parsed as FeatureMarker).featureId === "string" &&
      typeof (parsed as FeatureMarker).projectId === "string"
    ) {
      return {
        featureId: (parsed as FeatureMarker).featureId,
        projectId: (parsed as FeatureMarker).projectId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function assertMarkerOwnership(
  marker: FeatureMarker | null,
  input: EnsureFeatureBranchInput,
): void {
  if (!marker) {
    throw new ConflictError(
      `Branch '${input.branchName}' exists but is not a Jarvis-owned feature branch (missing ${MARKER_PATH})`,
    );
  }
  if (
    marker.featureId !== input.featureId ||
    marker.projectId !== input.projectId
  ) {
    throw new ConflictError(
      `Branch '${input.branchName}' is owned by feature '${marker.featureId}' / project '${marker.projectId}', not '${input.featureId}' / '${input.projectId}'`,
    );
  }
}

async function createBranchWithMarker(
  input: EnsureFeatureBranchInput,
): Promise<void> {
  const startPoint = input.baseSha ?? input.baseBranch;
  const baseCheck = await runGit(
    input.repoPath,
    ["rev-parse", "--verify", "--quiet", startPoint],
    { allowFailure: true },
  );
  if (baseCheck.code !== 0) {
    throw new Error(
      `Base '${startPoint}' not found in ${input.repoPath}`,
    );
  }

  await runGit(input.repoPath, ["branch", input.branchName, startPoint]);

  const tmp = await fsp.mkdtemp(
    path.join(input.repoPath, ".git", "jarvis-marker-"),
  );
  try {
    await runGit(input.repoPath, ["worktree", "add", "--detach", tmp, input.branchName]);
    // attach HEAD to the branch so commits update refs/heads/<branch>
    await runGit(tmp, ["checkout", input.branchName]);

    const markerDir = path.join(tmp, ".jarvis");
    await fsp.mkdir(markerDir, { recursive: true });
    const marker: FeatureMarker = {
      featureId: input.featureId,
      projectId: input.projectId,
    };
    await fsp.writeFile(
      path.join(markerDir, "feature.json"),
      `${JSON.stringify(marker, null, 2)}\n`,
      "utf8",
    );
    await runGit(tmp, ["add", MARKER_PATH]);
    await runGit(tmp, [
      "commit",
      "-m",
      `chore(jarvis): claim feature branch ${input.featureId}`,
    ]);
  } finally {
    await runGit(input.repoPath, ["worktree", "remove", "--force", tmp], {
      allowFailure: true,
    });
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

async function isWorktreeDirty(cwd: string): Promise<boolean> {
  const status = await runGit(cwd, ["status", "--porcelain"]);
  return status.stdout.trim().length > 0;
}

async function resolveSha(repoPath: string, rev: string): Promise<string> {
  const result = await runGit(repoPath, ["rev-parse", rev]);
  return result.stdout.trim();
}

async function refreshBaseBranch(
  input: RefreshBaseBranchInput,
): Promise<RefreshBaseBranchResult> {
  const remote = input.remote ?? "origin";
  const { repoPath, baseBranch } = input;

  const remoteCheck = await runGit(
    repoPath,
    ["remote", "get-url", remote],
    { allowFailure: true },
  );
  if (remoteCheck.code !== 0) {
    throw new Error(
      `Remote '${remote}' is not configured; cannot refresh base branch '${baseBranch}'`,
    );
  }

  const fetch = await runGit(
    repoPath,
    ["fetch", remote, baseBranch],
    { allowFailure: true },
  );
  if (fetch.code !== 0) {
    throw new Error(
      `Failed to fetch ${remote}/${baseBranch}: ${(fetch.stderr || fetch.stdout).trim()}`,
    );
  }

  const remoteRef = `${remote}/${baseBranch}`;
  const remoteTip = await runGit(
    repoPath,
    ["rev-parse", "--verify", "--quiet", remoteRef],
    { allowFailure: true },
  );
  if (remoteTip.code !== 0) {
    throw new Error(
      `Remote tip '${remoteRef}' not found after fetch`,
    );
  }
  const remoteSha = remoteTip.stdout.trim();

  const worktrees = await listWorktrees(repoPath);
  const baseCheckouts = worktrees.filter((wt) => wt.branch === baseBranch);
  for (const wt of baseCheckouts) {
    if (await isWorktreeDirty(wt.path)) {
      throw new ConflictError(
        `Local base branch '${baseBranch}' has uncommitted (dirty) changes in ${wt.path}`,
      );
    }
  }

  const localExists = await branchExists(repoPath, baseBranch);
  if (!localExists) {
    await runGit(repoPath, ["branch", baseBranch, remoteSha]);
    return { baseSha: await resolveSha(repoPath, baseBranch) };
  }

  const localSha = await resolveSha(repoPath, baseBranch);
  if (localSha === remoteSha) {
    return { baseSha: localSha };
  }

  const canFf = await runGit(
    repoPath,
    ["merge-base", "--is-ancestor", localSha, remoteSha],
    { allowFailure: true },
  );
  if (canFf.code !== 0) {
    throw new ConflictError(
      `Local base branch '${baseBranch}' has diverged from ${remoteRef} and cannot be fast-forwarded`,
    );
  }

  // Fast-forward only. Never hard-reset. Never force-push.
  if (baseCheckouts.length > 0) {
    for (const wt of baseCheckouts) {
      await runGit(wt.path, ["merge", "--ff-only", remoteRef]);
    }
  } else {
    await runGit(repoPath, [
      "update-ref",
      `refs/heads/${baseBranch}`,
      remoteSha,
      localSha,
    ]);
  }

  return { baseSha: await resolveSha(repoPath, baseBranch) };
}

async function ensureFeatureBranch(
  input: EnsureFeatureBranchInput,
): Promise<EnsureFeatureBranchResult> {
  const exists = await branchExists(input.repoPath, input.branchName);
  if (exists) {
    const marker = await readMarkerOnBranch(input.repoPath, input.branchName);
    assertMarkerOwnership(marker, input);
    // Never reset an existing branch - tip is left untouched (no auto-rebase).
    return { branchName: input.branchName, created: false };
  }

  await createBranchWithMarker(input);
  return { branchName: input.branchName, created: true };
}

/**
 * Resolve symlinks so paths like /tmp/... match git's /private/tmp/... on macOS.
 * If the path does not exist yet, canonicalize an existing parent when possible.
 */
async function canonicalizePath(target: string): Promise<string> {
  const resolved = path.resolve(target);
  try {
    return await fsp.realpath(resolved);
  } catch {
    // Path may not exist yet - walk up to an existing ancestor.
    let current = resolved;
    const suffix: string[] = [];
    while (current !== path.dirname(current)) {
      suffix.unshift(path.basename(current));
      current = path.dirname(current);
      try {
        const realParent = await fsp.realpath(current);
        return path.join(realParent, ...suffix);
      } catch {
        // keep walking
      }
    }
    return resolved;
  }
}

async function listWorktrees(
  repoPath: string,
): Promise<Array<{ path: string; branch: string | null }>> {
  const result = await runGit(repoPath, ["worktree", "list", "--porcelain"]);
  const entries: Array<{ path: string; branch: string | null }> = [];
  let currentPath: string | null = null;
  let currentBranch: string | null = null;

  for (const line of result.stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (currentPath) {
        entries.push({ path: currentPath, branch: currentBranch });
      }
      currentPath = line.slice("worktree ".length);
      currentBranch = null;
    } else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length);
      currentBranch = ref.replace(/^refs\/heads\//, "");
    } else if (line === "") {
      if (currentPath) {
        entries.push({ path: currentPath, branch: currentBranch });
        currentPath = null;
        currentBranch = null;
      }
    }
  }
  if (currentPath) {
    entries.push({ path: currentPath, branch: currentBranch });
  }
  return entries;
}

async function ensureWorktree(
  input: EnsureWorktreeInput,
): Promise<EnsureWorktreeResult> {
  const absolutePath = await canonicalizePath(input.worktreePath);
  const worktrees = await listWorktrees(input.repoPath);

  let existing: { path: string; branch: string | null } | undefined;
  for (const wt of worktrees) {
    const canonicalWt = await canonicalizePath(wt.path);
    if (canonicalWt === absolutePath) {
      existing = { path: canonicalWt, branch: wt.branch };
      break;
    }
  }

  if (existing) {
    if (existing.branch && existing.branch !== input.branchName) {
      throw new ConflictError(
        `Worktree '${absolutePath}' is checked out to '${existing.branch}', not '${input.branchName}'`,
      );
    }
    return { worktreePath: absolutePath, created: false };
  }

  // True orphan: directory exists on disk but is not a registered git worktree.
  // Heal by removing it so start/restart can recreate cleanly (e.g. after a crash).
  if (fs.existsSync(absolutePath) || fs.existsSync(path.resolve(input.worktreePath))) {
    const stalePath = fs.existsSync(absolutePath)
      ? absolutePath
      : path.resolve(input.worktreePath);
    await fsp.rm(stalePath, { recursive: true, force: true });
    await runGit(input.repoPath, ["worktree", "prune"], { allowFailure: true });
  }

  await fsp.mkdir(path.dirname(absolutePath), { recursive: true });
  await runGit(input.repoPath, [
    "worktree",
    "add",
    absolutePath,
    input.branchName,
  ]);

  const createdPath = await canonicalizePath(absolutePath);
  return { worktreePath: createdPath, created: true };
}

async function ensureUpstream(
  input: EnsureUpstreamInput,
): Promise<EnsureUpstreamResult> {
  const remote = input.remote ?? "origin";

  // Never force-push. Soft-fail on any push/remote problem.
  const remoteCheck = await runGit(
    input.repoPath,
    ["remote", "get-url", remote],
    { allowFailure: true },
  );
  if (remoteCheck.code !== 0) {
    return {
      status: "failed",
      reason: "remote unavailable",
      detail: remoteCheck.stderr.trim() || `Remote '${remote}' is not configured`,
    };
  }

  const push = await runGit(
    input.repoPath,
    ["push", "-u", remote, input.branchName],
    { allowFailure: true },
  );

  if (push.code !== 0) {
    return {
      status: "failed",
      reason: "push failed",
      detail: (push.stderr || push.stdout).trim() || `git push -u ${remote} ${input.branchName} failed`,
    };
  }

  return {
    status: "ok",
    remote,
    branchName: input.branchName,
  };
}

export function createGitPort(): GitPort {
  return {
    refreshBaseBranch,
    ensureFeatureBranch,
    ensureWorktree,
    ensureUpstream,
  };
}

export { MARKER_PATH };
