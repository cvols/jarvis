import { describe, it, expect } from "vitest";
import { ValidationError } from "./errors.js";
import { resolveProjectId } from "./project-resolution.js";

describe("resolveProjectId", () => {
  it("returns explicit flag when provided", () => {
    expect(
      resolveProjectId({ flag: "my-app", defaultProject: "other" }),
    ).toBe("my-app");
  });

  it("returns defaultProject when flag is absent", () => {
    expect(resolveProjectId({ defaultProject: "my-app" })).toBe("my-app");
  });

  it("throws when neither flag nor defaultProject resolves", () => {
    expect(() => resolveProjectId({})).toThrow(ValidationError);
    expect(() => resolveProjectId({})).toThrow(
      /project.*not resolved/i,
    );
  });
});
