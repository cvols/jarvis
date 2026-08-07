import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  ConflictError,
  NotFoundError,
  type ExecutionCreateInput,
  type ExecutionPatch,
  type ExecutionRecord,
  type ExecutionRepo,
  type ExecutionStatus,
} from "@jarvis/core";

const NON_TERMINAL: ReadonlySet<ExecutionStatus> = new Set([
  "created",
  "running",
  "blocked_on_decision",
]);

type ExecutionRow = {
  id: string;
  project_id: string;
  feature_id: string;
  spec_version: number;
  status: ExecutionStatus;
  agent: string;
  model: string;
  adapter_session_ref: string | null;
  adapter_kind: string | null;
  worktree_path: string | null;
  base_branch: string | null;
  base_sha: string | null;
  callback_token_hash: string | null;
  runner_pid: number | null;
  runner_started_at_ms: number | null;
  runner_fingerprint: string | null;
  started_at_ms: number | null;
  ended_at_ms: number | null;
  exit_summary: string | null;
  created_at_ms: number;
  updated_at_ms: number;
};

function mapExecution(row: ExecutionRow): ExecutionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    featureId: row.feature_id,
    specVersion: row.spec_version,
    status: row.status,
    agent: row.agent,
    model: row.model,
    adapterSessionRef: row.adapter_session_ref,
    adapterKind: row.adapter_kind,
    worktreePath: row.worktree_path,
    baseBranch: row.base_branch,
    baseSha: row.base_sha,
    callbackTokenHash: row.callback_token_hash,
    runnerPid: row.runner_pid,
    runnerStartedAtMs: row.runner_started_at_ms,
    runnerFingerprint: row.runner_fingerprint,
    startedAtMs: row.started_at_ms,
    endedAtMs: row.ended_at_ms,
    exitSummary: row.exit_summary,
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

export function createExecutionRepo(db: Database.Database): ExecutionRepo {
  const selectById = db.prepare("SELECT * FROM executions WHERE id = ?");
  const selectNonTerminal = db.prepare(`
    SELECT * FROM executions
    WHERE project_id = ?
      AND feature_id = ?
      AND status IN ('created', 'running', 'blocked_on_decision')
    LIMIT 1
  `);
  const selectByFeature = db.prepare(`
    SELECT * FROM executions
    WHERE project_id = ? AND feature_id = ?
    ORDER BY created_at_ms ASC
  `);
  const insert = db.prepare(`
    INSERT INTO executions (
      id, project_id, feature_id, spec_version, status, agent, model,
      adapter_session_ref, adapter_kind, worktree_path, base_branch, base_sha,
      callback_token_hash,
      runner_pid, runner_started_at_ms, runner_fingerprint,
      started_at_ms, ended_at_ms, exit_summary, created_at_ms, updated_at_ms
    ) VALUES (
      @id, @project_id, @feature_id, @spec_version, @status, @agent, @model,
      @adapter_session_ref, @adapter_kind, @worktree_path, @base_branch, @base_sha,
      @callback_token_hash,
      @runner_pid, @runner_started_at_ms, @runner_fingerprint,
      @started_at_ms, @ended_at_ms, @exit_summary, @created_at_ms, @updated_at_ms
    )
  `);
  const updateStmt = db.prepare(`
    UPDATE executions SET
      status = CASE WHEN @has_status = 1 THEN @status ELSE status END,
      adapter_session_ref = CASE
        WHEN @has_adapter_session_ref = 1 THEN @adapter_session_ref
        ELSE adapter_session_ref
      END,
      adapter_kind = CASE
        WHEN @has_adapter_kind = 1 THEN @adapter_kind
        ELSE adapter_kind
      END,
      worktree_path = CASE
        WHEN @has_worktree_path = 1 THEN @worktree_path
        ELSE worktree_path
      END,
      callback_token_hash = CASE
        WHEN @has_callback_token_hash = 1 THEN @callback_token_hash
        ELSE callback_token_hash
      END,
      runner_pid = CASE
        WHEN @has_runner_pid = 1 THEN @runner_pid
        ELSE runner_pid
      END,
      runner_started_at_ms = CASE
        WHEN @has_runner_started_at_ms = 1 THEN @runner_started_at_ms
        ELSE runner_started_at_ms
      END,
      runner_fingerprint = CASE
        WHEN @has_runner_fingerprint = 1 THEN @runner_fingerprint
        ELSE runner_fingerprint
      END,
      started_at_ms = CASE
        WHEN @has_started_at_ms = 1 THEN @started_at_ms
        ELSE started_at_ms
      END,
      ended_at_ms = CASE
        WHEN @has_ended_at_ms = 1 THEN @ended_at_ms
        ELSE ended_at_ms
      END,
      exit_summary = CASE
        WHEN @has_exit_summary = 1 THEN @exit_summary
        ELSE exit_summary
      END,
      updated_at_ms = @updated_at_ms
    WHERE id = @id
  `);

  return {
    async create(input: ExecutionCreateInput): Promise<ExecutionRecord> {
      if (NON_TERMINAL.has(input.status)) {
        const existing = selectNonTerminal.get(
          input.projectId,
          input.featureId,
        ) as ExecutionRow | undefined;
        if (existing) {
          throw new ConflictError(
            `Feature ${input.projectId}/${input.featureId} already has a non-terminal execution (${existing.id})`,
          );
        }
      }

      const now = Date.now();
      const id = randomUUID();
      const runner = input.runner ?? null;

      try {
        insert.run({
          id,
          project_id: input.projectId,
          feature_id: input.featureId,
          spec_version: input.specVersion,
          status: input.status,
          agent: input.agent,
          model: input.model,
          adapter_session_ref: input.adapterSessionRef ?? null,
          adapter_kind: input.adapterKind ?? null,
          worktree_path: input.worktreePath ?? null,
          base_branch: input.baseBranch ?? null,
          base_sha: input.baseSha ?? null,
          callback_token_hash: input.callbackTokenHash ?? null,
          runner_pid: runner?.pid ?? null,
          runner_started_at_ms: runner?.startedAtMs ?? null,
          runner_fingerprint: runner?.fingerprint ?? null,
          started_at_ms: input.startedAtMs ?? null,
          ended_at_ms: null,
          exit_summary: null,
          created_at_ms: now,
          updated_at_ms: now,
        });
      } catch (error) {
        if (isUniqueConstraintError(error) && NON_TERMINAL.has(input.status)) {
          throw new ConflictError(
            `Feature ${input.projectId}/${input.featureId} already has a non-terminal execution`,
            { cause: error },
          );
        }
        throw error;
      }

      const row = selectById.get(id) as ExecutionRow;
      return mapExecution(row);
    },

    async getById(id: string): Promise<ExecutionRecord | null> {
      const row = selectById.get(id) as ExecutionRow | undefined;
      return row ? mapExecution(row) : null;
    },

    async getNonTerminalByFeature(
      projectId: string,
      featureId: string,
    ): Promise<ExecutionRecord | null> {
      const row = selectNonTerminal.get(projectId, featureId) as
        | ExecutionRow
        | undefined;
      return row ? mapExecution(row) : null;
    },

    async listByFeature(
      projectId: string,
      featureId: string,
    ): Promise<ExecutionRecord[]> {
      const rows = selectByFeature.all(projectId, featureId) as ExecutionRow[];
      return rows.map(mapExecution);
    },

    async update(
      id: string,
      patch: ExecutionPatch,
    ): Promise<ExecutionRecord> {
      const existing = selectById.get(id) as ExecutionRow | undefined;
      if (!existing) {
        throw new NotFoundError(`Execution not found: ${id}`);
      }

      const nextStatus = patch.status ?? existing.status;
      if (NON_TERMINAL.has(nextStatus)) {
        const other = selectNonTerminal.get(
          existing.project_id,
          existing.feature_id,
        ) as ExecutionRow | undefined;
        if (other && other.id !== id) {
          throw new ConflictError(
            `Feature ${existing.project_id}/${existing.feature_id} already has a non-terminal execution (${other.id})`,
          );
        }
      }

      try {
        updateStmt.run({
          id,
          has_status: patch.status !== undefined ? 1 : 0,
          status: patch.status ?? null,
          has_adapter_session_ref: patch.adapterSessionRef !== undefined ? 1 : 0,
          adapter_session_ref: patch.adapterSessionRef ?? null,
          has_adapter_kind: patch.adapterKind !== undefined ? 1 : 0,
          adapter_kind: patch.adapterKind ?? null,
          has_worktree_path: patch.worktreePath !== undefined ? 1 : 0,
          worktree_path: patch.worktreePath ?? null,
          has_callback_token_hash: patch.callbackTokenHash !== undefined ? 1 : 0,
          callback_token_hash: patch.callbackTokenHash ?? null,
          has_runner_pid: patch.runnerPid !== undefined ? 1 : 0,
          runner_pid: patch.runnerPid ?? null,
          has_runner_started_at_ms:
            patch.runnerStartedAtMs !== undefined ? 1 : 0,
          runner_started_at_ms: patch.runnerStartedAtMs ?? null,
          has_runner_fingerprint: patch.runnerFingerprint !== undefined ? 1 : 0,
          runner_fingerprint: patch.runnerFingerprint ?? null,
          has_started_at_ms: patch.startedAtMs !== undefined ? 1 : 0,
          started_at_ms: patch.startedAtMs ?? null,
          has_ended_at_ms: patch.endedAtMs !== undefined ? 1 : 0,
          ended_at_ms: patch.endedAtMs ?? null,
          has_exit_summary: patch.exitSummary !== undefined ? 1 : 0,
          exit_summary: patch.exitSummary ?? null,
          updated_at_ms: Date.now(),
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new ConflictError(
            `Feature ${existing.project_id}/${existing.feature_id} already has a non-terminal execution`,
            { cause: error },
          );
        }
        throw error;
      }

      const row = selectById.get(id) as ExecutionRow;
      return mapExecution(row);
    },
  };
}
