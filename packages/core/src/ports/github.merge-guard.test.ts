import { describe, it, expect } from "vitest";
import fs from "node:fs";
import type { GitHubPort } from "./github.js";

describe("GitHubPort surface", () => {
  it("has no merge-to-main method", () => {
    const keys = Object.keys(
      Object.getOwnPropertyDescriptors({} as GitHubPort),
    );
    expect(keys).not.toContain("merge");
    expect(keys).not.toContain("mergeToMain");
    expect(keys).not.toContain("mergeFeatureToMain");

    const src = fs.readFileSync(
      new URL("./github.ts", import.meta.url),
      "utf8",
    );
    expect(src).not.toMatch(/merge/i);
  });
});
