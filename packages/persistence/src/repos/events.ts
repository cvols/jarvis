import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type {
  EventAppendInput,
  EventRecord,
  EventRepo,
} from "@jarvis/core";

type EventRow = {
  id: string;
  project_id: string;
  feature_id: string | null;
  execution_id: string | null;
  type: string;
  payload_json: string;
  created_at_ms: number;
};

function mapEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    featureId: row.feature_id,
    executionId: row.execution_id,
    type: row.type,
    payloadJson: row.payload_json,
    createdAtMs: row.created_at_ms,
  };
}

export function createEventRepo(db: Database.Database): EventRepo {
  const selectById = db.prepare("SELECT * FROM events WHERE id = ?");
  const selectByFeature = db.prepare(`
    SELECT * FROM events
    WHERE project_id = ? AND feature_id = ?
    ORDER BY created_at_ms ASC
  `);
  const selectByExecution = db.prepare(`
    SELECT * FROM events
    WHERE execution_id = ?
    ORDER BY created_at_ms ASC
  `);
  const insert = db.prepare(`
    INSERT INTO events (
      id, project_id, feature_id, execution_id, type, payload_json, created_at_ms
    ) VALUES (
      @id, @project_id, @feature_id, @execution_id, @type, @payload_json, @created_at_ms
    )
  `);

  return {
    async append(input: EventAppendInput): Promise<EventRecord> {
      const id = input.id ?? randomUUID();
      const createdAtMs = input.createdAtMs ?? Date.now();
      insert.run({
        id,
        project_id: input.projectId,
        feature_id: input.featureId ?? null,
        execution_id: input.executionId ?? null,
        type: input.type,
        payload_json: input.payloadJson,
        created_at_ms: createdAtMs,
      });
      const row = selectById.get(id) as EventRow;
      return mapEvent(row);
    },

    async listByFeature(
      projectId: string,
      featureId: string,
    ): Promise<EventRecord[]> {
      const rows = selectByFeature.all(projectId, featureId) as EventRow[];
      return rows.map(mapEvent);
    },

    async listByExecution(executionId: string): Promise<EventRecord[]> {
      const rows = selectByExecution.all(executionId) as EventRow[];
      return rows.map(mapEvent);
    },
  };
}
