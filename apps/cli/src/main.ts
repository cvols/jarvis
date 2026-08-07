#!/usr/bin/env node
import { Command } from "commander";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { compose } from "./compose.js";
import {
  runAnswer,
  runAsk,
  runComplete,
  runHistory,
  runProjectRegister,
  runResume,
  runShow,
  runStart,
  runStatus,
} from "./commands/index.js";
import { createStdoutWriter } from "./render.js";
import { runRepl } from "./repl.js";
import { JarvisError } from "@jarvis/core";

function collectOption(value: string, previous: string[]): string[] {
  previous.push(value);
  return previous;
}

function defaultJarvisBin(): string | undefined {
  try {
    return fileURLToPath(import.meta.url);
  } catch {
    return undefined;
  }
}

export function createProgram(options?: {
  composeFn?: typeof compose;
  env?: NodeJS.ProcessEnv;
}): Command {
  const composeFn = options?.composeFn ?? compose;
  const env = options?.env ?? process.env;
  const writer = createStdoutWriter();

  const program = new Command();
  program
    .name("jarvis")
    .description("Jarvis V0 feature orchestration CLI")
    .version("0.0.0");

  const project = program
    .command("project")
    .description("Project registration");
  project
    .command("register")
    .description("Register a project from its Project Workspace")
    .argument("<projectId>", "project id")
    .option(
      "--workspace <path>",
      "workspace path (default: projects_root/<id>)",
    )
    .option(
      "--set-default",
      "set default_project in ~/.jarvis/config.toml",
    )
    .action(
      async (
        projectId: string,
        opts: { workspace?: string; setDefault?: boolean },
      ) => {
        const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
        await runProjectRegister(
          api,
          {
            projectId,
            workspace: opts.workspace,
            setDefault: opts.setDefault,
          },
          writer,
        );
      },
    );

  program
    .command("start")
    .description("Start a feature execution")
    .argument("<featureId>", "feature id")
    .option("--project <projectId>", "project id")
    .action(async (featureId: string, opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runStart(api, { featureId, project: opts.project }, writer);
    });

  program
    .command("status")
    .description("Show project orchestration status")
    .option("--project <projectId>", "project id")
    .action(async (opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runStatus(api, { project: opts.project }, writer);
    });

  program
    .command("show")
    .description("Show feature detail")
    .argument("<featureId>", "feature id")
    .option("--project <projectId>", "project id")
    .action(async (featureId: string, opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runShow(api, { featureId, project: opts.project }, writer);
    });

  program
    .command("answer")
    .description("Answer a pending decision (does not resume)")
    .argument("<featureId>", "feature id")
    .argument("<answer...>", "answer text")
    .option("--project <projectId>", "project id")
    .option("--decision <decisionId>", "decision id when multiple pending")
    .action(
      async (
        featureId: string,
        answerParts: string[],
        opts: { project?: string; decision?: string },
      ) => {
        const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
        await runAnswer(
          api,
          {
            featureId,
            project: opts.project,
            decisionId: opts.decision,
            answer: answerParts.join(" "),
          },
          writer,
        );
      },
    );

  program
    .command("resume")
    .description("Resume after an answered decision")
    .argument("<featureId>", "feature id")
    .option("--project <projectId>", "project id")
    .action(async (featureId: string, opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runResume(api, { featureId, project: opts.project }, writer);
    });

  program
    .command("complete")
    .description("Mark feature complete after human review")
    .argument("<featureId>", "feature id")
    .option("--project <projectId>", "project id")
    .action(async (featureId: string, opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runComplete(api, { featureId, project: opts.project }, writer);
    });

  program
    .command("history")
    .description("Show append-only runtime events for a feature")
    .argument("<featureId>", "feature id")
    .option("--project <projectId>", "project id")
    .action(async (featureId: string, opts: { project?: string }) => {
      const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
      await runHistory(api, { featureId, project: opts.project }, writer);
    });

  program
    .command("ask")
    .description(
      "Agent callback: request a human decision (uses JARVIS_* env, not --feature)",
    )
    .requiredOption("--type <type>", "decision type (e.g. product)")
    .requiredOption("--question <question>", "question for the human")
    .option("--why <why>", "why the decision is needed")
    .option(
      "--option <option>",
      "optional choice (repeatable)",
      collectOption,
      [] as string[],
    )
    .option("--recommendation <recommendation>", "recommended option")
    .option("--context <context>", "repo/context notes")
    .action(
      async (opts: {
        type: string;
        question: string;
        why?: string;
        option: string[];
        recommendation?: string;
        context?: string;
      }) => {
        const { api } = composeFn({
          env,
          jarvisBin: defaultJarvisBin(),
          skipReconcile: true,
        });
        await runAsk(
          api,
          {
            type: opts.type,
            question: opts.question,
            why: opts.why,
            options: opts.option.length > 0 ? opts.option : undefined,
            recommendation: opts.recommendation,
            repoContext: opts.context,
          },
          env,
          writer,
        );
      },
    );

  return program;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const program = createProgram();
  program.exitOverride();
  program.showHelpAfterError(false);

  try {
    if (argv.length === 0) {
      const writer = createStdoutWriter();
      const { api } = compose({
        env: process.env,
        jarvisBin: defaultJarvisBin(),
      });
      await runRepl({ api, writer });
      return;
    }

    await program.parseAsync(process.argv);
  } catch (error) {
    // Commander uses exitCode for --help/-V; treat those as success.
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "commander.helpDisplayed" ||
        error.code === "commander.version")
    ) {
      return;
    }
    const message =
      error instanceof JarvisError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    process.stderr.write(`error: ${message}\n`);
    process.exitCode = 1;
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  void main();
}

export { main };
