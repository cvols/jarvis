import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type {
  EnsureDraftFeaturePrInput,
  EnsureDraftFeaturePrResult,
  GitHubPort,
} from "@jarvis/core";

const execFileAsync = promisify(execFile);

export type CommandResult = {
  stdout: string;
  stderr: string;
  code: number;
};

export type CommandRunner = (
  command: string,
  args: string[],
  options: { cwd: string },
) => Promise<CommandResult>;

export type GitHubPortDeps = {
  runCommand?: CommandRunner;
};

type GhPrRef = {
  number: number;
  url: string;
};

function isAuthFailure(result: CommandResult): boolean {
  const combined = `${result.stderr}\n${result.stdout}`.toLowerCase();
  return (
    result.code !== 0 &&
    (combined.includes("not logged in") ||
      combined.includes("gh auth login") ||
      combined.includes("authentication") ||
      combined.includes("unauthorized") ||
      combined.includes("401") ||
      combined.includes("bad credentials"))
  );
}

function detailFrom(result: CommandResult, fallback: string): string {
  return (result.stderr || result.stdout).trim() || fallback;
}

function defaultRunCommand(
  command: string,
  args: string[],
  options: { cwd: string },
): Promise<CommandResult> {
  return runGh(command, args, options.cwd, { allowFailure: true });
}

async function runGh(
  command: string,
  args: string[],
  cwd: string,
  options?: { allowFailure?: boolean },
): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      encoding: "utf8",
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
      code?: number | string;
      message?: string;
    };

    if (err.code === "ENOENT") {
      const result: CommandResult = {
        stdout: "",
        stderr: `${command} not found`,
        code: 127,
      };
      if (options?.allowFailure) {
        return result;
      }
      throw new Error(result.stderr);
    }

    const result: CommandResult = {
      stdout: err.stdout?.toString() ?? "",
      stderr: err.stderr?.toString() ?? err.message ?? String(error),
      code: typeof err.code === "number" ? err.code : 1,
    };
    if (options?.allowFailure) {
      return result;
    }
    throw new Error(
      `${command} ${args.join(" ")} failed (cwd=${cwd}): ${result.stderr || result.stdout}`,
    );
  }
}

function parseGhPrRefs(raw: string): GhPrRef[] {
  const parsed: unknown = JSON.parse(raw || "[]");
  if (!Array.isArray(parsed)) {
    return [];
  }
  const refs: GhPrRef[] = [];
  for (const item of parsed) {
    if (
      typeof item === "object" &&
      item !== null &&
      "number" in item &&
      "url" in item &&
      typeof item.number === "number" &&
      typeof item.url === "string"
    ) {
      refs.push({ number: item.number, url: item.url });
    }
  }
  return refs;
}

function parseGhPrRef(raw: string): GhPrRef | null {
  const refs = parseGhPrRefs(raw.startsWith("[") ? raw : `[${raw}]`);
  return refs[0] ?? null;
}

async function ensureDraftFeaturePr(
  input: EnsureDraftFeaturePrInput,
  runCommand: CommandRunner,
): Promise<EnsureDraftFeaturePrResult> {
  const auth = await runCommand("gh", ["auth", "status"], {
    cwd: input.repoPath,
  });
  if (auth.code !== 0) {
    if (isAuthFailure(auth)) {
      return {
        status: "skipped",
        reason: "unauthenticated",
        detail: detailFrom(auth, "gh is not authenticated"),
      };
    }
    return {
      status: "skipped",
      reason: "unavailable",
      detail: detailFrom(auth, "gh auth status failed"),
    };
  }

  const list = await runCommand(
    "gh",
    [
      "pr",
      "list",
      "--head",
      input.branchName,
      "--base",
      input.baseBranch,
      "--json",
      "number,url",
      "--state",
      "all",
    ],
    { cwd: input.repoPath },
  );

  if (list.code !== 0) {
    if (isAuthFailure(list)) {
      return {
        status: "skipped",
        reason: "unauthenticated",
        detail: detailFrom(list, "gh is not authenticated"),
      };
    }
    return {
      status: "skipped",
      reason: "unavailable",
      detail: detailFrom(list, "gh pr list failed"),
    };
  }

  const existing = parseGhPrRefs(list.stdout);
  if (existing.length > 0) {
    return {
      status: "exists",
      number: existing[0].number,
      url: existing[0].url,
    };
  }

  const create = await runCommand(
    "gh",
    [
      "pr",
      "create",
      "--draft",
      "--base",
      input.baseBranch,
      "--head",
      input.branchName,
      "--title",
      input.title,
      "--body",
      input.body,
      "--json",
      "number,url",
    ],
    { cwd: input.repoPath },
  );

  if (create.code !== 0) {
    if (isAuthFailure(create)) {
      return {
        status: "skipped",
        reason: "unauthenticated",
        detail: detailFrom(create, "gh is not authenticated"),
      };
    }
    return {
      status: "skipped",
      reason: "unavailable",
      detail: detailFrom(create, "gh pr create failed"),
    };
  }

  const created = parseGhPrRef(create.stdout);
  if (!created) {
    return {
      status: "skipped",
      reason: "unavailable",
      detail: "gh pr create succeeded but returned no PR metadata",
    };
  }

  return {
    status: "created",
    number: created.number,
    url: created.url,
  };
}

export function createGitHubPort(deps: GitHubPortDeps = {}): GitHubPort {
  const runCommand = deps.runCommand ?? defaultRunCommand;

  return {
    ensureDraftFeaturePr: (input) => ensureDraftFeaturePr(input, runCommand),
  };
}

export { runGh };
