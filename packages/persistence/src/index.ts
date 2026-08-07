import type { PersistencePort } from "@jarvis/core";
import { openDatabase } from "./db.js";
import { createDecisionRepo } from "./repos/decisions.js";
import { createEventRepo } from "./repos/events.js";
import { createExecutionRepo } from "./repos/executions.js";
import { createFeatureRepo } from "./repos/features.js";
import { createProjectRepo } from "./repos/projects.js";

export function createSqlitePersistence(dbPath: string): PersistencePort {
  const db = openDatabase(dbPath);
  return {
    projects: createProjectRepo(db),
    features: createFeatureRepo(db),
    executions: createExecutionRepo(db),
    decisions: createDecisionRepo(db),
    events: createEventRepo(db),
  };
}

export { openDatabase } from "./db.js";
export { runMigrations } from "./migrations.js";
export { createFsProjectWorkspace } from "./workspace-fs.js";
