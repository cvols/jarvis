import type {
  EnsureFeatureBranchInput,
  EnsureFeatureBranchResult,
  EnsureUpstreamInput,
  EnsureUpstreamResult,
  EnsureWorktreeInput,
  EnsureWorktreeResult,
  GitPort,
} from "../ports/git.js";

export type FakeGitCall =
  | { method: "ensureFeatureBranch"; input: EnsureFeatureBranchInput }
  | { method: "ensureWorktree"; input: EnsureWorktreeInput }
  | { method: "ensureUpstream"; input: EnsureUpstreamInput };

export type FakeGitPortOptions = {
  ensureFeatureBranch?: (
    input: EnsureFeatureBranchInput,
  ) => Promise<EnsureFeatureBranchResult> | EnsureFeatureBranchResult;
  ensureWorktree?: (
    input: EnsureWorktreeInput,
  ) => Promise<EnsureWorktreeResult> | EnsureWorktreeResult;
  ensureUpstream?: (
    input: EnsureUpstreamInput,
  ) => Promise<EnsureUpstreamResult> | EnsureUpstreamResult;
};

export type FakeGitPort = GitPort & {
  calls: FakeGitCall[];
  resetCalls(): void;
};

export function createFakeGitPort(
  options: FakeGitPortOptions = {},
): FakeGitPort {
  const calls: FakeGitCall[] = [];
  const createdBranches = new Set<string>();
  const createdWorktrees = new Set<string>();

  return {
    calls,
    resetCalls() {
      calls.length = 0;
    },
    async ensureFeatureBranch(input) {
      calls.push({ method: "ensureFeatureBranch", input });
      if (options.ensureFeatureBranch) {
        return await options.ensureFeatureBranch(input);
      }
      const key = `${input.repoPath}::${input.branchName}`;
      const created = !createdBranches.has(key);
      createdBranches.add(key);
      return { branchName: input.branchName, created };
    },
    async ensureWorktree(input) {
      calls.push({ method: "ensureWorktree", input });
      if (options.ensureWorktree) {
        return await options.ensureWorktree(input);
      }
      const created = !createdWorktrees.has(input.worktreePath);
      createdWorktrees.add(input.worktreePath);
      return { worktreePath: input.worktreePath, created };
    },
    async ensureUpstream(input) {
      calls.push({ method: "ensureUpstream", input });
      if (options.ensureUpstream) {
        return await options.ensureUpstream(input);
      }
      return {
        status: "ok",
        remote: input.remote ?? "origin",
        branchName: input.branchName,
      };
    },
  };
}
