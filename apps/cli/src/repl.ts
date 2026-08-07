import * as readline from "node:readline";
import { JarvisError } from "@jarvis/core";
import type { JarvisApi } from "./api.js";
import {
  runAnswer,
  runComplete,
  runHistory,
  runResume,
  runShow,
  runStart,
  runStatus,
} from "./commands/index.js";
import { renderLines, type RenderWriter } from "./render.js";

export type ParsedReplLine =
  | { kind: "empty" }
  | { kind: "help" }
  | { kind: "exit" }
  | { kind: "status"; project?: string }
  | { kind: "show"; featureId: string; project?: string }
  | { kind: "start"; featureId: string; project?: string }
  | { kind: "resume"; featureId: string; project?: string }
  | { kind: "complete"; featureId: string; project?: string }
  | { kind: "history"; featureId: string; project?: string }
  | {
      kind: "answer";
      featureId: string;
      answer: string;
      decisionId?: string;
      project?: string;
    }
  | { kind: "error"; message: string };

export type ReplDispatchResult = "continue" | "exit";

function tokenize(line: string): string[] {
  return line.trim().split(/\s+/).filter((t) => t.length > 0);
}

function extractFlag(
  tokens: string[],
  flag: string,
): { value?: string; rest: string[]; error?: string } {
  const idx = tokens.indexOf(flag);
  if (idx === -1) {
    return { rest: tokens };
  }
  if (idx + 1 >= tokens.length) {
    return {
      rest: tokens,
      error: `Missing value for ${flag}`,
    };
  }
  const value = tokens[idx + 1]!;
  return {
    value,
    rest: [...tokens.slice(0, idx), ...tokens.slice(idx + 2)],
  };
}

function requireFeatureId(
  tokens: string[],
  command: string,
): { featureId: string; rest: string[] } | { error: string } {
  if (tokens.length === 0) {
    return { error: `${command} requires <featureId>` };
  }
  return { featureId: tokens[0]!, rest: tokens.slice(1) };
}

/** Parse one REPL line into a typed command (no I/O). */
export function parseReplLine(line: string): ParsedReplLine {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return { kind: "empty" };
  }

  const tokens = tokenize(trimmed);
  const command = tokens[0]!.toLowerCase();
  const args = tokens.slice(1);

  switch (command) {
    case "help":
    case "?":
      return { kind: "help" };
    case "exit":
    case "quit":
      return { kind: "exit" };
    case "status": {
      const project = extractFlag(args, "--project");
      if (project.error) return { kind: "error", message: project.error };
      if (project.rest.length > 0) {
        return {
          kind: "error",
          message: `Unexpected arguments for status: ${project.rest.join(" ")}`,
        };
      }
      return { kind: "status", project: project.value };
    }
    case "show":
    case "start":
    case "resume":
    case "complete":
    case "history": {
      const project = extractFlag(args, "--project");
      if (project.error) return { kind: "error", message: project.error };
      const id = requireFeatureId(project.rest, command);
      if ("error" in id) return { kind: "error", message: id.error };
      if (id.rest.length > 0) {
        return {
          kind: "error",
          message: `Unexpected arguments for ${command}: ${id.rest.join(" ")}`,
        };
      }
      return { kind: command, featureId: id.featureId, project: project.value };
    }
    case "answer": {
      const project = extractFlag(args, "--project");
      if (project.error) return { kind: "error", message: project.error };
      const decision = extractFlag(project.rest, "--decision");
      if (decision.error) return { kind: "error", message: decision.error };
      const id = requireFeatureId(decision.rest, "answer");
      if ("error" in id) return { kind: "error", message: id.error };
      if (id.rest.length === 0) {
        return {
          kind: "error",
          message: "answer requires <featureId> <answer...>",
        };
      }
      return {
        kind: "answer",
        featureId: id.featureId,
        answer: id.rest.join(" "),
        decisionId: decision.value,
        project: project.value,
      };
    }
    case "ask":
      return {
        kind: "error",
        message:
          "ask is agent-facing only - use the jarvis ask subcommand, not the REPL",
      };
    default:
      return {
        kind: "error",
        message: `Unknown command: ${command}. Type help for available commands.`,
      };
  }
}

export function formatReplHelp(): string[] {
  return [
    "Orchestration commands (same APIs as jarvis CLI):",
    "  status [--project <id>]",
    "  show <featureId> [--project <id>]",
    "  start <featureId> [--project <id>]",
    "  answer <featureId> [--decision <id>] [--project <id>] <answer...>",
    "  resume <featureId> [--project <id>]",
    "  complete <featureId> [--project <id>]",
    "  history <featureId> [--project <id>]",
    "  help",
    "  exit",
    "",
    "Note: answer records a decision only - call resume to continue execution.",
    "Register a project once via CLI: jarvis project register <id>",
  ];
}

/** Dispatch a parsed line through existing command handlers. */
export async function dispatchReplCommand(
  api: JarvisApi,
  parsed: ParsedReplLine,
  writer: RenderWriter,
): Promise<ReplDispatchResult> {
  switch (parsed.kind) {
    case "empty":
      return "continue";
    case "exit":
      return "exit";
    case "help":
      renderLines(writer, formatReplHelp());
      return "continue";
    case "error":
      writer.writeLine(`error: ${parsed.message}`);
      return "continue";
    case "status":
      await runStatus(api, { project: parsed.project }, writer);
      return "continue";
    case "show":
      await runShow(
        api,
        { featureId: parsed.featureId, project: parsed.project },
        writer,
      );
      return "continue";
    case "start":
      await runStart(
        api,
        { featureId: parsed.featureId, project: parsed.project },
        writer,
      );
      return "continue";
    case "answer":
      await runAnswer(
        api,
        {
          featureId: parsed.featureId,
          answer: parsed.answer,
          decisionId: parsed.decisionId,
          project: parsed.project,
        },
        writer,
      );
      return "continue";
    case "resume":
      await runResume(
        api,
        { featureId: parsed.featureId, project: parsed.project },
        writer,
      );
      return "continue";
    case "complete":
      await runComplete(
        api,
        { featureId: parsed.featureId, project: parsed.project },
        writer,
      );
      return "continue";
    case "history":
      await runHistory(
        api,
        { featureId: parsed.featureId, project: parsed.project },
        writer,
      );
      return "continue";
  }
}

export type RunReplOptions = {
  api: JarvisApi;
  writer: RenderWriter;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  /** Skip banner (tests). */
  quiet?: boolean;
};

function formatError(error: unknown): string {
  if (error instanceof JarvisError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Interactive orchestration REPL - primary UX for bare `jarvis`. */
export async function runRepl(options: RunReplOptions): Promise<void> {
  const { api, writer } = options;
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;

  if (!options.quiet) {
    writer.writeLine(
      "Jarvis orchestration REPL. Type help for commands, exit to quit.",
    );
  }

  const rl = readline.createInterface({
    input,
    output,
    prompt: "jarvis> ",
    terminal: output === process.stdout && Boolean(process.stdout.isTTY),
  });

  rl.prompt();

  try {
    for await (const line of rl) {
      try {
        const result = await dispatchReplCommand(
          api,
          parseReplLine(line),
          writer,
        );
        if (result === "exit") {
          writer.writeLine("Goodbye.");
          break;
        }
      } catch (error) {
        writer.writeLine(`error: ${formatError(error)}`);
      }
      rl.prompt();
    }
  } finally {
    rl.close();
  }
}
