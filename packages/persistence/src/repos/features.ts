import type Database from "better-sqlite3";
import {
  NotFoundError,
  type FeaturePatch,
  type FeatureRecord,
  type FeatureRepo,
  type FeatureUpsertInput,
} from "@jarvis/core";

type FeatureRow = {
  id: string;
  project_id: string;
  status: FeatureRecord["status"];
  observed_spec_version: number | null;
  branch_name: string | null;
  worktree_path: string | null;
  github_pr_number: number | null;
  github_pr_url: string | null;
  created_at_ms: number;
  updated_at_ms: number;
};

function mapFeature(row: FeatureRow): FeatureRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    observedSpecVersion: row.observed_spec_version,
    branchName: row.branch_name,
    worktreePath: row.worktree_path,
    githubPrNumber: row.github_pr_number,
    githubPrUrl: row.github_pr_url,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

export function createFeatureRepo(db: Database.Database): FeatureRepo {
  const selectById = db.prepare(
    "SELECT * FROM features WHERE project_id = ? AND id = ?",
  );
  const selectByProject = db.prepare(
    "SELECT * FROM features WHERE project_id = ? ORDER BY id ASC",
  );
  const insert = db.prepare(`
    INSERT INTO features (
      id, project_id, status, observed_spec_version, branch_name, worktree_path,
      github_pr_number, github_pr_url, created_at_ms, updated_at_ms
    ) VALUES (
      @id, @project_id, @status, @observed_spec_version, @branch_name, @worktree_path,
      @github_pr_number, @github_pr_url, @created_at_ms, @updated_at_ms
    )
    ON CONFLICT(project_id, id) DO UPDATE SET
      status = excluded.status,
      observed_spec_version = excluded.observed_spec_version,
      branch_name = excluded.branch_name,
      worktree_path = excluded.worktree_path,
      github_pr_number = excluded.github_pr_number,
      github_pr_url = excluded.github_pr_url,
      updated_at_ms = excluded.updated_at_ms
  `);
  const updateStmt = db.prepare(`
    UPDATE features SET
      status = COALESCE(@status, status),
      observed_spec_version = CASE
        WHEN @has_observed_spec_version = 1 THEN @observed_spec_version
        ELSE observed_spec_version
      END,
      branch_name = CASE
        WHEN @has_branch_name = 1 THEN @branch_name
        ELSE branch_name
      END,
      worktree_path = CASE
        WHEN @has_worktree_path = 1 THEN @worktree_path
        ELSE worktree_path
      END,
      github_pr_number = CASE
        WHEN @has_github_pr_number = 1 THEN @github_pr_number
        ELSE github_pr_number
      END,
      github_pr_url = CASE
        WHEN @has_github_pr_url = 1 THEN @github_pr_url
        ELSE github_pr_url
      END,
      updated_at_ms = @updated_at_ms
    WHERE project_id = @project_id AND id = @id
  `);

  return {
    async upsert(input: FeatureUpsertInput): Promise<FeatureRecord> {
      const now = Date.now();
      const existing = selectById.get(input.projectId, input.id) as
        | FeatureRow
        | undefined;
      insert.run({
        id: input.id,
        project_id: input.projectId,
        status: input.status,
        observed_spec_version: input.observedSpecVersion ?? null,
        branch_name: input.branchName ?? null,
        worktree_path: input.worktreePath ?? null,
        github_pr_number: input.githubPrNumber ?? null,
        github_pr_url: input.githubPrUrl ?? null,
        created_at_ms: existing?.created_at_ms ?? now,
        updated_at_ms: now,
      });
      const row = selectById.get(input.projectId, input.id) as FeatureRow;
      return mapFeature(row);
    },

    async getById(
      projectId: string,
      featureId: string,
    ): Promise<FeatureRecord | null> {
      const row = selectById.get(projectId, featureId) as FeatureRow | undefined;
      return row ? mapFeature(row) : null;
    },

    async listByProject(projectId: string): Promise<FeatureRecord[]> {
      const rows = selectByProject.all(projectId) as FeatureRow[];
      return rows.map(mapFeature);
    },

    async update(
      projectId: string,
      featureId: string,
      patch: FeaturePatch,
    ): Promise<FeatureRecord> {
      const existing = selectById.get(projectId, featureId) as
        | FeatureRow
        | undefined;
      if (!existing) {
        throw new NotFoundError(
          `Feature not found: ${projectId}/${featureId}`,
        );
      }

      updateStmt.run({
        project_id: projectId,
        id: featureId,
        status: patch.status ?? null,
        has_observed_spec_version: patch.observedSpecVersion !== undefined ? 1 : 0,
        observed_spec_version: patch.observedSpecVersion ?? null,
        has_branch_name: patch.branchName !== undefined ? 1 : 0,
        branch_name: patch.branchName ?? null,
        has_worktree_path: patch.worktreePath !== undefined ? 1 : 0,
        worktree_path: patch.worktreePath ?? null,
        has_github_pr_number: patch.githubPrNumber !== undefined ? 1 : 0,
        github_pr_number: patch.githubPrNumber ?? null,
        has_github_pr_url: patch.githubPrUrl !== undefined ? 1 : 0,
        github_pr_url: patch.githubPrUrl ?? null,
        updated_at_ms: Date.now(),
      });

      const row = selectById.get(projectId, featureId) as FeatureRow;
      return mapFeature(row);
    },
  };
}
