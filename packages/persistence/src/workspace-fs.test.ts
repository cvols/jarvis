import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFsProjectWorkspace } from "./workspace-fs.js";

const fixtureRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../fixtures/project-workspace/reliq",
);

describe("createFsProjectWorkspace", () => {
  const workspace = createFsProjectWorkspace();

  it("loads approved specification with metadata.toml as authoritative specVersion", async () => {
    const spec = await workspace.loadApprovedSpecification({
      workspacePath: fixtureRoot,
      featureId: "TCG-200",
    });

    expect(spec).toEqual({
      featureId: "TCG-200",
      title: "Player inventory capacity",
      specVersion: 1,
      productStatus: "approved",
      body: expect.stringContaining("Player inventory capacity"),
    });
    expect(spec.body).toContain("configurable maximum slot count");
  });

  it("rejects draft features for execution load", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-ws-draft-"));
    try {
      const featureDir = path.join(dir, "features", "TCG-DRAFT");
      fs.mkdirSync(featureDir, { recursive: true });
      fs.writeFileSync(
        path.join(featureDir, "metadata.toml"),
        [
          'id = "TCG-DRAFT"',
          'title = "Draft only"',
          'status = "draft"',
          "specVersion = 1",
          'createdAt = "2026-08-01T12:00:00Z"',
        ].join("\n") + "\n",
      );
      fs.writeFileSync(path.join(featureDir, "spec.md"), "# Draft\n");

      await expect(
        workspace.loadApprovedSpecification({
          workspacePath: dir,
          featureId: "TCG-DRAFT",
        }),
      ).rejects.toThrow(/draft/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("writeFeatureDecision", () => {
    let dir: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-ws-dec-"));
      fs.mkdirSync(path.join(dir, "features", "TCG-200"), { recursive: true });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it("writes durable decision via temp+rename under features/<id>/decisions/", async () => {
      const renameSpy = vi.spyOn(fsp, "rename");

      const result = await workspace.writeFeatureDecision({
        workspacePath: dir,
        featureId: "TCG-200",
        decisionId: "dec_abcdefghij",
        type: "product",
        question: "Max inventory slots?",
        answer: "40",
        answeredAtMs: Date.UTC(2026, 7, 7, 20, 4, 0),
        why: "Balance pass",
      });

      expect(result.relativePath).toMatch(
        /^features\/TCG-200\/decisions\/2026-08-07T20-04-00Z_abcdefgh\.md$/,
      );
      expect(renameSpy).toHaveBeenCalled();
      const absolute = path.join(dir, result.relativePath);
      expect(fs.existsSync(absolute)).toBe(true);
      const content = fs.readFileSync(absolute, "utf8");
      expect(content).toContain("dec_abcdefghij");
      expect(content).toContain("Max inventory slots?");
      expect(content).toContain("40");
      expect(content).toContain("Balance pass");
    });

    it("does not leave durable answered file when rename fails", async () => {
      vi.spyOn(fsp, "rename").mockRejectedValueOnce(new Error("rename failed"));

      await expect(
        workspace.writeFeatureDecision({
          workspacePath: dir,
          featureId: "TCG-200",
          decisionId: "dec_failcase01",
          type: "product",
          question: "Should this persist?",
          answer: "no",
          answeredAtMs: Date.UTC(2026, 7, 7, 20, 4, 0),
        }),
      ).rejects.toThrow(/rename failed/);

      const decisionsDir = path.join(dir, "features", "TCG-200", "decisions");
      if (fs.existsSync(decisionsDir)) {
        const durable = fs
          .readdirSync(decisionsDir)
          .filter((name) => name.endsWith(".md") && !name.includes(".tmp"));
        expect(durable).toEqual([]);
      }
    });
  });
});
