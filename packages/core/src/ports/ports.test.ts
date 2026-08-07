import { describe, it, expectTypeOf } from "vitest";
import type { AgentAdapter, GitPort, GitHubPort, PersistencePort } from "../index.js";

describe("ports", () => {
  it("exposes adapter and infra ports as types", () => {
    expectTypeOf<AgentAdapter>().toHaveProperty("start");
    expectTypeOf<AgentAdapter>().toHaveProperty("resume");
    expectTypeOf<GitPort>().toHaveProperty("refreshBaseBranch");
    expectTypeOf<GitPort>().toHaveProperty("ensureFeatureBranch");
    expectTypeOf<GitHubPort>().toHaveProperty("ensureDraftFeaturePr");
    expectTypeOf<PersistencePort>().toBeObject();
  });
});
