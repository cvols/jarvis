import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSqlitePersistence } from "./index.js";

describe("persistence", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-db-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("inserts feature and enforces one non-terminal execution", async () => {
    const db = createSqlitePersistence(path.join(dir, "state.sqlite"));
    await db.projects.upsert({
      id: "reliq",
      name: "reliq",
      workspacePath: "/tmp/ws",
      repoPath: "/tmp/repo",
      defaultAgent: "cursor",
      defaultModel: "grok",
    });
    await db.features.upsert({
      id: "TCG-200",
      projectId: "reliq",
      status: "ready",
      observedSpecVersion: 1,
    });
    const ex1 = await db.executions.create({
      projectId: "reliq",
      featureId: "TCG-200",
      specVersion: 1,
      status: "running",
      agent: "cursor",
      model: "grok",
      baseBranch: "dev",
      baseSha: "abc123deadbeef",
    });
    await expect(
      db.executions.create({
        projectId: "reliq",
        featureId: "TCG-200",
        specVersion: 1,
        status: "created",
        agent: "cursor",
        model: "grok",
      }),
    ).rejects.toThrow(/non-terminal/i);
    expect(ex1.id).toBeTruthy();
    expect(ex1.baseBranch).toBe("dev");
    expect(ex1.baseSha).toBe("abc123deadbeef");
  });
});
