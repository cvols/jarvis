export type EnsureFeatureBranchInput = {
  repoPath: string;
  branchName: string;
  baseBranch: string;
  projectId: string;
  featureId: string;
};

export type EnsureFeatureBranchResult = {
  branchName: string;
  created: boolean;
};

export type EnsureWorktreeInput = {
  repoPath: string;
  branchName: string;
  worktreePath: string;
};

export type EnsureWorktreeResult = {
  worktreePath: string;
  created: boolean;
};

export type EnsureUpstreamInput = {
  repoPath: string;
  branchName: string;
  remote?: string;
};

export type EnsureUpstreamResult =
  | { status: "ok"; remote: string; branchName: string }
  | { status: "failed"; reason: string; detail: string };

export interface GitPort {
  ensureFeatureBranch(
    input: EnsureFeatureBranchInput,
  ): Promise<EnsureFeatureBranchResult>;
  ensureWorktree(input: EnsureWorktreeInput): Promise<EnsureWorktreeResult>;
  ensureUpstream(input: EnsureUpstreamInput): Promise<EnsureUpstreamResult>;
}
