import type Database from "better-sqlite3";

type Migration = {
  id: number;
  name: string;
  sql: string;
};

const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE projects (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        repo_path TEXT NOT NULL,
        default_agent TEXT NOT NULL,
        default_model TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE features (
        id TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id),
        status TEXT NOT NULL,
        observed_spec_version INTEGER,
        branch_name TEXT,
        worktree_path TEXT,
        github_pr_number INTEGER,
        github_pr_url TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (project_id, id)
      );

      CREATE INDEX features_by_project ON features(project_id);

      CREATE TABLE executions (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT NOT NULL,
        feature_id TEXT NOT NULL,
        spec_version INTEGER NOT NULL,
        status TEXT NOT NULL,
        agent TEXT NOT NULL,
        model TEXT NOT NULL,
        adapter_session_ref TEXT,
        adapter_kind TEXT,
        worktree_path TEXT,
        callback_token_hash TEXT,
        runner_pid INTEGER,
        runner_started_at_ms INTEGER,
        runner_fingerprint TEXT,
        started_at_ms INTEGER,
        ended_at_ms INTEGER,
        exit_summary TEXT,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        FOREIGN KEY (project_id, feature_id) REFERENCES features(project_id, id)
      );

      CREATE INDEX executions_by_feature ON executions(project_id, feature_id);

      CREATE UNIQUE INDEX executions_one_non_terminal
        ON executions(project_id, feature_id)
        WHERE status IN ('created', 'running', 'blocked_on_decision');

      CREATE TABLE decisions (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT NOT NULL,
        feature_id TEXT NOT NULL,
        execution_id TEXT NOT NULL REFERENCES executions(id),
        spec_version INTEGER NOT NULL,
        status TEXT NOT NULL,
        type TEXT NOT NULL,
        question TEXT NOT NULL,
        why TEXT,
        options_json TEXT,
        recommendation TEXT,
        repo_context TEXT,
        answer TEXT,
        answered_at_ms INTEGER,
        workspace_path TEXT,
        scope TEXT NOT NULL DEFAULT 'feature',
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        FOREIGN KEY (project_id, feature_id) REFERENCES features(project_id, id)
      );

      CREATE INDEX decisions_by_feature ON decisions(project_id, feature_id);

      CREATE UNIQUE INDEX decisions_one_pending
        ON decisions(project_id, feature_id)
        WHERE status = 'pending';

      CREATE TABLE events (
        id TEXT PRIMARY KEY NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id),
        feature_id TEXT,
        execution_id TEXT,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL
      );

      CREATE INDEX events_by_feature ON events(project_id, feature_id);
      CREATE INDEX events_by_execution ON events(execution_id);
    `,
  },
  {
    id: 2,
    name: "executions_base_branch_sha",
    sql: `
      ALTER TABLE executions ADD COLUMN base_branch TEXT;
      ALTER TABLE executions ADD COLUMN base_sha TEXT;
    `,
  },
];

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at_ms INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    db
      .prepare("SELECT id FROM schema_migrations")
      .all()
      .map((row) => (row as { id: number }).id),
  );

  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (id, name, applied_at_ms) VALUES (?, ?, ?)",
  );

  const apply = db.transaction((migration: Migration) => {
    db.exec(migration.sql);
    insertMigration.run(migration.id, migration.name, Date.now());
  });

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.id)) {
      apply(migration);
    }
  }
}
