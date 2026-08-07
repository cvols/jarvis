import { describe, expect, it } from "vitest";
import { createFakeGitPort } from "./fake-git.js";

describe("createFakeGitPort", () => {
  it("records calls and tracks create vs reuse", async () => {
    const git = createFakeGitPort();

    const first = await git.ensureFeatureBranch({
      repoPath: "/repo",
      branchName: "feature/x",
      baseBranch: "main",
      projectId: "p1",
      featureId: "F1",
    });
    const second = await git.ensureFeatureBranch({
      repoPath: "/repo",
      branchName: "feature/x",
      baseBranch: "main",
      projectId: "p1",
      featureId: "F1",
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(git.calls).toHaveLength(2);
    expect(git.calls[0]?.method).toBe("ensureFeatureBranch");
  });

  it("allows override of ensureUpstream soft failure", async () => {
    const git = createFakeGitPort({
      ensureUpstream: async () => ({
        status: "failed",
        reason: "no remote",
        detail: "origin missing",
      }),
    });

    const result = await git.ensureUpstream({
      repoPath: "/repo",
      branchName: "feature/x",
    });

    expect(result).toEqual({
      status: "failed",
      reason: "no remote",
      detail: "origin missing",
    });
  });
});
