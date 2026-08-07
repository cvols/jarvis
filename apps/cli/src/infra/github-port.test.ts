import { describe, expect, it } from "vitest";
import { createGitHubPort, type CommandRunner } from "./github-port.js";

function mockRunner(
  handler: (
    command: string,
    args: string[],
  ) => { stdout: string; stderr: string; code: number },
): CommandRunner {
  return async (command, args) => handler(command, args);
}

describe("createGitHubPort", () => {
  it("returns skipped unauthenticated when gh auth fails", async () => {
    const port = createGitHubPort({
      runCommand: mockRunner((command, args) => {
        expect(command).toBe("gh");
        expect(args).toEqual(["auth", "status"]);
        return {
          code: 1,
          stdout: "",
          stderr: "You are not logged into any GitHub hosts. Run: gh auth login",
        };
      }),
    });

    const result = await port.ensureDraftFeaturePr({
      repoPath: "/tmp/repo",
      branchName: "feature/TCG-100-test",
      baseBranch: "main",
      title: "Draft: TCG-100",
      body: "Human merge only.",
    });

    expect(result).toEqual({
      status: "skipped",
      reason: "unauthenticated",
      detail: expect.stringMatching(/not logged in/i),
    });
  });

  it("returns exists when a draft PR is already open for the branch", async () => {
    const port = createGitHubPort({
      runCommand: mockRunner((_command, args) => {
        if (args[0] === "auth") {
          return { code: 0, stdout: "Logged in", stderr: "" };
        }
        if (args[0] === "pr" && args[1] === "list") {
          return {
            code: 0,
            stdout: JSON.stringify([
              { number: 42, url: "https://github.com/org/repo/pull/42" },
            ]),
            stderr: "",
          };
        }
        throw new Error(`unexpected gh call: ${args.join(" ")}`);
      }),
    });

    const result = await port.ensureDraftFeaturePr({
      repoPath: "/tmp/repo",
      branchName: "feature/TCG-100-test",
      baseBranch: "main",
      title: "Draft: TCG-100",
      body: "Human merge only.",
    });

    expect(result).toEqual({
      status: "exists",
      number: 42,
      url: "https://github.com/org/repo/pull/42",
    });
  });

  it("creates a draft PR when none exists", async () => {
    const calls: string[][] = [];
    const port = createGitHubPort({
      runCommand: mockRunner((_command, args) => {
        calls.push(args);
        if (args[0] === "auth") {
          return { code: 0, stdout: "Logged in", stderr: "" };
        }
        if (args[0] === "pr" && args[1] === "list") {
          return { code: 0, stdout: "[]", stderr: "" };
        }
        if (args[0] === "pr" && args[1] === "create") {
          return {
            code: 0,
            stdout: JSON.stringify({
              number: 7,
              url: "https://github.com/org/repo/pull/7",
            }),
            stderr: "",
          };
        }
        throw new Error(`unexpected gh call: ${args.join(" ")}`);
      }),
    });

    const result = await port.ensureDraftFeaturePr({
      repoPath: "/tmp/repo",
      branchName: "feature/TCG-100-test",
      baseBranch: "dev",
      title: "Draft: TCG-100",
      body: "Human merge only.",
    });

    expect(result).toEqual({
      status: "created",
      number: 7,
      url: "https://github.com/org/repo/pull/7",
    });
    expect(calls.some((args) => args.includes("--draft"))).toBe(true);
    const createArgs = calls.find(
      (args) => args[0] === "pr" && args[1] === "create",
    );
    expect(createArgs).toBeTruthy();
    const baseIdx = createArgs!.indexOf("--base");
    expect(createArgs![baseIdx + 1]).toBe("dev");
  });
});
