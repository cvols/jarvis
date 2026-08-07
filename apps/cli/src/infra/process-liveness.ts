import type { ProcessLivenessPort } from "@jarvis/core";

/**
 * Thin OS liveness check via `process.kill(pid, 0)`.
 * Does not validate fingerprint against kernel start time in V0;
 * reconcile still fail-safes on missing/incomplete identity.
 */
export function createProcessLivenessPort(): ProcessLivenessPort {
  return {
    check(identity) {
      try {
        process.kill(identity.pid, 0);
        return { status: "alive" };
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        if (err.code === "ESRCH") {
          return { status: "dead" };
        }
        return {
          status: "ambiguous",
          reason: err.code
            ? `process.kill(0) failed: ${err.code}`
            : `process.kill(0) failed: ${String(error)}`,
        };
      }
    },
  };
}
