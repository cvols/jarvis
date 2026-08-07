import { describe, it, expect } from "vitest";
import { ConflictError } from "../errors.js";
import { transitionFeature } from "./feature-machine.js";
import { transitionExecution } from "./execution-machine.js";

describe("feature machine", () => {
  it("start: ready -> running", () => {
    expect(transitionFeature("ready", { type: "START" })).toBe("running");
  });

  it("ask: running -> needs_decision", () => {
    expect(transitionFeature("running", { type: "DECISION_REQUESTED" })).toBe(
      "needs_decision",
    );
  });

  it("answer does not leave needs_decision", () => {
    expect(transitionFeature("needs_decision", { type: "DECISION_ANSWERED" })).toBe(
      "needs_decision",
    );
  });

  it("resume success: needs_decision -> running", () => {
    expect(transitionFeature("needs_decision", { type: "RESUME_SUCCEEDED" })).toBe(
      "running",
    );
  });

  it("clean completion: running -> awaiting_human_review", () => {
    expect(
      transitionFeature("running", { type: "EXECUTION_COMPLETED" }),
    ).toBe("awaiting_human_review");
  });

  it("complete only from awaiting_human_review", () => {
    expect(
      transitionFeature("awaiting_human_review", { type: "COMPLETE" }),
    ).toBe("complete");
    expect(() => transitionFeature("running", { type: "COMPLETE" })).toThrow(
      ConflictError,
    );
  });

  it("start from failed or interrupted -> running", () => {
    expect(transitionFeature("failed", { type: "START" })).toBe("running");
    expect(transitionFeature("interrupted", { type: "START" })).toBe("running");
  });

  it("start from awaiting_human_review -> running", () => {
    expect(transitionFeature("awaiting_human_review", { type: "START" })).toBe(
      "running",
    );
  });

  it("execution failure and interruption from running", () => {
    expect(transitionFeature("running", { type: "EXECUTION_FAILED" })).toBe(
      "failed",
    );
    expect(transitionFeature("running", { type: "EXECUTION_INTERRUPTED" })).toBe(
      "interrupted",
    );
  });

  it("rejects illegal transitions", () => {
    expect(() => transitionFeature("complete", { type: "START" })).toThrow(
      ConflictError,
    );
    expect(() => transitionFeature("running", { type: "START" })).toThrow(
      ConflictError,
    );
    expect(() => transitionFeature("needs_decision", { type: "START" })).toThrow(
      ConflictError,
    );
    expect(() =>
      transitionFeature("ready", { type: "DECISION_REQUESTED" }),
    ).toThrow(ConflictError);
  });
});

describe("execution machine", () => {
  it("start: created -> running", () => {
    expect(transitionExecution("created", { type: "START" })).toBe("running");
  });

  it("reconcile may interrupt orphaned created", () => {
    expect(
      transitionExecution("created", { type: "EXECUTION_INTERRUPTED" }),
    ).toBe("interrupted");
    expect(transitionExecution("created", { type: "EXECUTION_FAILED" })).toBe(
      "failed",
    );
  });

  it("keeps blocked_on_decision after answer until resume", () => {
    expect(
      transitionExecution("blocked_on_decision", { type: "DECISION_ANSWERED" }),
    ).toBe("blocked_on_decision");
    expect(
      transitionExecution("blocked_on_decision", { type: "RESUME_SUCCEEDED" }),
    ).toBe("running");
  });

  it("decision request and blocked exit: running -> blocked_on_decision", () => {
    expect(
      transitionExecution("running", { type: "DECISION_REQUESTED" }),
    ).toBe("blocked_on_decision");
    expect(transitionExecution("running", { type: "BLOCKED" })).toBe(
      "blocked_on_decision",
    );
  });

  it("terminal outcomes from running", () => {
    expect(
      transitionExecution("running", { type: "EXECUTION_COMPLETED" }),
    ).toBe("completed");
    expect(transitionExecution("running", { type: "EXECUTION_FAILED" })).toBe(
      "failed",
    );
    expect(
      transitionExecution("running", { type: "EXECUTION_INTERRUPTED" }),
    ).toBe("interrupted");
  });

  it("rejects illegal transitions", () => {
    expect(() => transitionExecution("completed", { type: "START" })).toThrow(
      ConflictError,
    );
    expect(() => transitionExecution("running", { type: "START" })).toThrow(
      ConflictError,
    );
    expect(() =>
      transitionExecution("blocked_on_decision", { type: "BLOCKED" }),
    ).toThrow(ConflictError);
    expect(() =>
      transitionExecution("running", { type: "RESUME_SUCCEEDED" }),
    ).toThrow(ConflictError);
  });
});
