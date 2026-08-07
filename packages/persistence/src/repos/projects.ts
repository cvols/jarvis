import type Database from "better-sqlite3";
import type {
  ProjectRecord,
  ProjectRepo,
  ProjectUpsertInput,
} from "@jarvis/core";

type ProjectRow = {
  id: string;
  name: string;
  workspace_path: string;
  repo_path: string;
  default_agent: string;
  default_model: string;
  created_at_ms: number;
  updated_at_ms: number;
};

function mapProject(row: ProjectRow): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    workspacePath: row.workspace_path,
    repoPath: row.repo_path,
    defaultAgent: row.default_agent,
    defaultModel: row.default_model,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

export function createProjectRepo(db: Database.Database): ProjectRepo {
  const selectById = db.prepare("SELECT * FROM projects WHERE id = ?");
  const selectAll = db.prepare("SELECT * FROM projects ORDER BY id ASC");
  const insert = db.prepare(`
    INSERT INTO projects (
      id, name, workspace_path, repo_path, default_agent, default_model,
      created_at_ms, updated_at_ms
    ) VALUES (
      @id, @name, @workspace_path, @repo_path, @default_agent, @default_model,
      @created_at_ms, @updated_at_ms
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      workspace_path = excluded.workspace_path,
      repo_path = excluded.repo_path,
      default_agent = excluded.default_agent,
      default_model = excluded.default_model,
      updated_at_ms = excluded.updated_at_ms
  `);

  return {
    async upsert(input: ProjectUpsertInput): Promise<ProjectRecord> {
      const now = Date.now();
      const existing = selectById.get(input.id) as ProjectRow | undefined;
      insert.run({
        id: input.id,
        name: input.name,
        workspace_path: input.workspacePath,
        repo_path: input.repoPath,
        default_agent: input.defaultAgent,
        default_model: input.defaultModel,
        created_at_ms: existing?.created_at_ms ?? now,
        updated_at_ms: now,
      });
      const row = selectById.get(input.id) as ProjectRow;
      return mapProject(row);
    },

    async getById(id: string): Promise<ProjectRecord | null> {
      const row = selectById.get(id) as ProjectRow | undefined;
      return row ? mapProject(row) : null;
    },

    async list(): Promise<ProjectRecord[]> {
      const rows = selectAll.all() as ProjectRow[];
      return rows.map(mapProject);
    },
  };
}
