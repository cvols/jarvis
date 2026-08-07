import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  ConflictError,
  NotFoundError,
  type DecisionAnswerPatch,
  type DecisionCreateInput,
  type DecisionRecord,
  type DecisionRepo,
  type DecisionScope,
  type DecisionStatus,
} from "@jarvis/core";

type DecisionRow = {
  id: string;
  project_id: string;
  feature_id: string;
  execution_id: string;
  spec_version: number;
  status: DecisionStatus;
  type: string;
  question: string;
  why: string | null;
  options_json: string | null;
  recommendation: string | null;
  repo_context: string | null;
  answer: string | null;
  answered_at_ms: number | null;
  workspace_path: string | null;
  scope: DecisionScope;
  created_at_ms: number;
  updated_at_ms: number;
};

function mapDecision(row: DecisionRow): DecisionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    featureId: row.feature_id,
    executionId: row.execution_id,
    specVersion: row.spec_version,
    status: row.status,
    type: row.type,
    question: row.question,
    why: row.why,
    optionsJson: row.options_json,
    recommendation: row.recommendation,
    repoContext: row.repo_context,
    answer: row.answer,
    answeredAtMs: row.answered_at_ms,
    workspacePath: row.workspace_path,
    scope: row.scope,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: string }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

export function createDecisionRepo(db: Database.Database): DecisionRepo {
  const selectById = db.prepare("SELECT * FROM decisions WHERE id = ?");
  const selectPending = db.prepare(`
    SELECT * FROM decisions
    WHERE project_id = ? AND feature_id = ? AND status = 'pending'
    LIMIT 1
  `);
  const selectByFeature = db.prepare(`
    SELECT * FROM decisions
    WHERE project_id = ? AND feature_id = ?
    ORDER BY created_at_ms ASC
  `);
  const insert = db.prepare(`
    INSERT INTO decisions (
      id, project_id, feature_id, execution_id, spec_version, status, type,
      question, why, options_json, recommendation, repo_context,
      answer, answered_at_ms, workspace_path, scope, created_at_ms, updated_at_ms
    ) VALUES (
      @id, @project_id, @feature_id, @execution_id, @spec_version, @status, @type,
      @question, @why, @options_json, @recommendation, @repo_context,
      @answer, @answered_at_ms, @workspace_path, @scope, @created_at_ms, @updated_at_ms
    )
  `);
  const markAnsweredStmt = db.prepare(`
    UPDATE decisions SET
      status = 'answered',
      answer = @answer,
      answered_at_ms = @answered_at_ms,
      workspace_path = @workspace_path,
      updated_at_ms = @updated_at_ms
    WHERE id = @id AND status = 'pending'
  `);

  return {
    async create(input: DecisionCreateInput): Promise<DecisionRecord> {
      const now = Date.now();
      const id = input.id ?? randomUUID();

      try {
        insert.run({
          id,
          project_id: input.projectId,
          feature_id: input.featureId,
          execution_id: input.executionId,
          spec_version: input.specVersion,
          status: input.status,
          type: input.type,
          question: input.question,
          why: input.why ?? null,
          options_json: input.optionsJson ?? null,
          recommendation: input.recommendation ?? null,
          repo_context: input.repoContext ?? null,
          answer: null,
          answered_at_ms: null,
          workspace_path: null,
          scope: input.scope ?? "feature",
          created_at_ms: now,
          updated_at_ms: now,
        });
      } catch (error) {
        if (isUniqueConstraintError(error) && input.status === "pending") {
          throw new ConflictError(
            `Feature ${input.projectId}/${input.featureId} already has a pending decision`,
            { cause: error },
          );
        }
        throw error;
      }

      const row = selectById.get(id) as DecisionRow;
      return mapDecision(row);
    },

    async getById(id: string): Promise<DecisionRecord | null> {
      const row = selectById.get(id) as DecisionRow | undefined;
      return row ? mapDecision(row) : null;
    },

    async getPendingByFeature(
      projectId: string,
      featureId: string,
    ): Promise<DecisionRecord | null> {
      const row = selectPending.get(projectId, featureId) as
        | DecisionRow
        | undefined;
      return row ? mapDecision(row) : null;
    },

    async listByFeature(
      projectId: string,
      featureId: string,
    ): Promise<DecisionRecord[]> {
      const rows = selectByFeature.all(projectId, featureId) as DecisionRow[];
      return rows.map(mapDecision);
    },

    async markAnswered(
      id: string,
      patch: DecisionAnswerPatch,
    ): Promise<DecisionRecord> {
      const existing = selectById.get(id) as DecisionRow | undefined;
      if (!existing) {
        throw new NotFoundError(`Decision not found: ${id}`);
      }
      if (existing.status !== "pending") {
        throw new ConflictError(`Decision ${id} is not pending`);
      }

      const result = markAnsweredStmt.run({
        id,
        answer: patch.answer,
        answered_at_ms: patch.answeredAtMs,
        workspace_path: patch.workspacePath,
        updated_at_ms: Date.now(),
      });

      if (result.changes === 0) {
        throw new ConflictError(`Decision ${id} is not pending`);
      }

      const row = selectById.get(id) as DecisionRow;
      return mapDecision(row);
    },
  };
}
