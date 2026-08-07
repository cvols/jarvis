export type EnsureDraftFeaturePrInput = {
  repoPath: string;
  branchName: string;
  baseBranch: string;
  title: string;
  body: string;
};

export type EnsureDraftFeaturePrResult =
  | { status: "created"; number: number; url: string }
  | { status: "exists"; number: number; url: string }
  | {
      status: "skipped";
      reason: "unauthenticated" | "unavailable";
      detail: string;
    };

export interface GitHubPort {
  ensureDraftFeaturePr(
    input: EnsureDraftFeaturePrInput,
  ): Promise<EnsureDraftFeaturePrResult>;
}
