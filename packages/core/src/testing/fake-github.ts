import type {
  EnsureDraftFeaturePrInput,
  EnsureDraftFeaturePrResult,
  GitHubPort,
} from "../ports/github.js";

export type FakeGitHubCall = {
  method: "ensureDraftFeaturePr";
  input: EnsureDraftFeaturePrInput;
};

export type FakeGitHubPortOptions = {
  ensureDraftFeaturePr?: (
    input: EnsureDraftFeaturePrInput,
  ) => Promise<EnsureDraftFeaturePrResult> | EnsureDraftFeaturePrResult;
};

export type FakeGitHubPort = GitHubPort & {
  calls: FakeGitHubCall[];
  resetCalls(): void;
};

export function createFakeGitHubPort(
  options: FakeGitHubPortOptions = {},
): FakeGitHubPort {
  const calls: FakeGitHubCall[] = [];

  return {
    calls,
    resetCalls() {
      calls.length = 0;
    },
    async ensureDraftFeaturePr(input) {
      calls.push({ method: "ensureDraftFeaturePr", input });
      if (options.ensureDraftFeaturePr) {
        return await options.ensureDraftFeaturePr(input);
      }
      return {
        status: "skipped",
        reason: "unauthenticated",
        detail: "fake github skips by default",
      };
    },
  };
}
