import { homedir } from "node:os";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { parse as parseToml } from "smol-toml";
import { createCursorAgentAdapter } from "@jarvis/adapters-cursor";
import type { ClockPort, IdPort } from "@jarvis/core";
import {
  createFsProjectWorkspace,
  createSqlitePersistence,
} from "@jarvis/persistence";
import { createJarvisApi, type JarvisApi } from "./api.js";
import { createGitPort } from "./infra/git-port.js";
import { createGitHubPort } from "./infra/github-port.js";
import { createProcessLivenessPort } from "./infra/process-liveness.js";
import { createStdoutWriter, type RenderWriter } from "./render.js";

export type JarvisGlobalConfig = {
  defaultProject?: string;
  worktreeRoot: string;
  projectsRoot: string;
};

export type ComposeOptions = {
  home?: string;
  env?: NodeJS.ProcessEnv;
  writer?: RenderWriter;
  /** Absolute path to jarvis binary for agent PATH/JARVIS_BIN. */
  jarvisBin?: string;
  skipReconcile?: boolean;
};

export type ComposeResult = {
  api: JarvisApi;
  home: string;
  config: JarvisGlobalConfig;
  dbPath: string;
};

function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return path.join(home, value.slice(2));
  return value;
}

function resolveJarvisHome(env: NodeJS.ProcessEnv): string {
  const fromEnv = env.JARVIS_HOME?.trim();
  if (fromEnv && fromEnv.length > 0) {
    return path.resolve(expandHome(fromEnv, homedir()));
  }
  return path.join(homedir(), ".jarvis");
}

function loadConfig(home: string): JarvisGlobalConfig {
  const configPath = path.join(home, "config.toml");
  const defaults: JarvisGlobalConfig = {
    worktreeRoot: path.join(home, "worktrees"),
    projectsRoot: path.join(home, "projects"),
  };

  if (!fs.existsSync(configPath)) {
    return defaults;
  }

  const raw = fs.readFileSync(configPath, "utf8");
  const parsed = parseToml(raw) as Record<string, unknown>;

  const defaultProject =
    typeof parsed.default_project === "string" &&
    parsed.default_project.trim().length > 0
      ? parsed.default_project.trim()
      : undefined;

  const worktreeRoot =
    typeof parsed.worktree_root === "string" &&
    parsed.worktree_root.trim().length > 0
      ? path.resolve(expandHome(parsed.worktree_root.trim(), home))
      : defaults.worktreeRoot;

  const projectsRoot =
    typeof parsed.projects_root === "string" &&
    parsed.projects_root.trim().length > 0
      ? path.resolve(expandHome(parsed.projects_root.trim(), home))
      : defaults.projectsRoot;

  return {
    defaultProject,
    worktreeRoot,
    projectsRoot,
  };
}

const systemClock: ClockPort = {
  nowMs: () => Date.now(),
};

const systemIds: IdPort = {
  createId: () => `id_${randomUUID()}`,
};

/**
 * Composition root: load ~/.jarvis (or JARVIS_HOME) config, open sqlite, wire ports.
 */
export function compose(options: ComposeOptions = {}): ComposeResult {
  const env = options.env ?? process.env;
  const home = options.home ?? resolveJarvisHome(env);
  fs.mkdirSync(home, { recursive: true });

  const config = loadConfig(home);
  fs.mkdirSync(config.worktreeRoot, { recursive: true });

  const dbPath = path.join(home, "state.sqlite");
  const persistence = createSqlitePersistence(dbPath);
  const workspace = createFsProjectWorkspace();
  const git = createGitPort();
  const github = createGitHubPort();
  const liveness = createProcessLivenessPort();
  const writer = options.writer ?? createStdoutWriter();

  const agent = createCursorAgentAdapter({
    jarvisBin: options.jarvisBin,
  });

  const api = createJarvisApi({
    persistence,
    workspace,
    agent,
    git,
    github,
    clock: systemClock,
    ids: systemIds,
    liveness,
    worktreeRoot: config.worktreeRoot,
    projectsRoot: config.projectsRoot,
    home,
    defaultProject: config.defaultProject,
    writer,
    skipReconcile: options.skipReconcile,
  });

  return { api, home, config, dbPath };
}
