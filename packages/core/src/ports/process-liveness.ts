import type { RunnerIdentity } from "../types.js";

export type LivenessStatus =
  | { status: "alive" }
  | { status: "dead" }
  | { status: "ambiguous"; reason: string };

export interface ProcessLivenessPort {
  check(identity: RunnerIdentity): LivenessStatus | Promise<LivenessStatus>;
}
