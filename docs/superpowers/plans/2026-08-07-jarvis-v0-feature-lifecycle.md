# Jarvis V0 Feature Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-first Jarvis V0 that proves one feature orchestration loop: approved spec → branch/worktree → (optional draft PR) → Cursor/fake agent → `jarvis ask` → answer → resume → human `complete`, with no merge-to-main capability.

**Architecture:** pnpm TypeScript workspace. `packages/core` owns orchestrator + ports only. `packages/persistence` and `packages/adapters-cursor` implement contracts. `apps/cli` is the composition root. SQLite holds disposable runtime state; Project Workspace holds durable product authority. Foreground runner is replaceable without changing state machines.

**Tech Stack:** Node.js 22+, TypeScript 5.x, pnpm workspaces, Vitest, `better-sqlite3`, `smol-toml`, `zod` (runtime validation at boundaries), Commander (CLI args). No framework beyond that.

**Spec:** [`docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md`](../specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md)

## Global Constraints

- Core must not import `packages/persistence`, `packages/adapters-cursor`, or concrete git/`gh` modules
- Composition root is `apps/cli` only
- Runtime state disposable; Project Workspace durable
- `defaultAgent` and `defaultModel` are separate config fields
- Answer and resume are separate operations
- Execution pins immutable `specVersion` at start; stale resume rejected (no override)
- At most one non-terminal execution per feature
- No `merge` API/command/port method for feature → main
- No Product Brain, Linear sync, child PRs, background daemon, or empty Claude/Codex stubs
- CI must not require Cursor or GitHub credentials
- Never use em dash in user-facing copy; use plain dash `-`
- Do not commit secrets or `~/.jarvis` runtime state into the repo
- Prefer quality/simplicity over development-cost shortcuts
- Configured base branch is project-specific (reliq: `dev`, not assumed `main`)
- Before agent start: refresh base (fetch + safe fast-forward) → create/ensure feature branch from that SHA → dedicated worktree; agent workspace is ONLY that worktree
- Features/agents never share branch, worktree, CWD, or uncommitted changes
- Never hard-reset/discard base work; never force-push; fail clearly on dirty/diverged base
- Persist `base_branch` + `base_sha` on each execution at start

## File structure (create)

```text
jarvis/
  package.json                 # pnpm workspace root
  pnpm-workspace.yaml
  tsconfig.base.json
  vitest.config.ts
  .gitignore
  README.md
  apps/cli/
    package.json
    tsconfig.json
    src/
      main.ts                  # entry
      compose.ts               # composition root
      commands/*.ts            # start, status, show, answer, resume, complete, history, ask
      repl.ts
      render.ts                # AgentEvent → terminal
      infra/
        git-port.ts            # GitPort impl (child_process git)
        github-port.ts         # GitHubPort impl (gh)
        process-liveness.ts    # PID + fingerprint checks
  packages/core/
    package.json
    tsconfig.json
    src/
      index.ts
      types.ts
      ports/
        agent.ts
        git.ts
        github.ts
        linear.ts
        persistence.ts
        workspace.ts
        clock.ts
        id.ts
      state/
        feature-machine.ts
        execution-machine.ts
      project-resolution.ts
      orchestrator.ts
      reconcile.ts
      runner.ts                # foreground ExecutionRunner port + default
      errors.ts
    src/**/*.test.ts
  packages/persistence/
    package.json
    tsconfig.json
    src/
      index.ts
      db.ts
      migrations.ts
      repos/*.ts
      workspace-fs.ts          # ProjectWorkspacePort impl
    src/**/*.test.ts
  packages/adapters-cursor/
    package.json
    tsconfig.json
    src/
      index.ts
      cursor-adapter.ts
      parse-events.ts
    src/**/*.test.ts
  fixtures/
    project-workspace/
      reliq/
        config.toml
        features/
          TCG-200/
            metadata.toml
            spec.md
```

---

### Task 1: Monorepo scaffold and test harness

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`, `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`, `packages/core/src/smoke.test.ts`
- Create: `packages/persistence/package.json`, `packages/adapters-cursor/package.json`, `apps/cli/package.json` (stubs exporting nothing yet)

**Interfaces:**
- Consumes: none
- Produces: runnable `pnpm test` workspace

- [ ] **Step 1: Write root workspace files**

`pnpm-workspace.yaml`:
```yaml
packages:
  - "apps/*"
  - "packages/*"
```

Root `package.json`:
```json
{
  "name": "jarvis",
  "private": true,
  "packageManager": "pnpm@9.15.0",
  "scripts": {
    "build": "pnpm -r run build",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "pnpm -r run typecheck"
  },
  "devDependencies": {
    "typescript": "^5.8.2",
    "vitest": "^3.0.5",
    "@types/node": "^22.13.4"
  }
}
```

`.gitignore`:
```gitignore
node_modules/
dist/
*.tsbuildinfo
.DS_Store
.env
.env.*
*.db
*.sqlite
coverage/
```

- [ ] **Step 2: Add core package smoke test**

`packages/core/src/smoke.test.ts`:
```ts
import { describe, it, expect } from "vitest";

describe("workspace", () => {
  it("runs vitest", () => {
    expect(1 + 1).toBe(2);
  });
});
```

`packages/core/package.json` name `@jarvis/core`, `"type": "module"`, scripts `build`/`typecheck`, main `src/index.ts`.

- [ ] **Step 3: Install and verify tests pass**

Run: `pnpm install && pnpm test`
Expected: PASS (smoke test)

- [ ] **Step 4: Commit**

```bash
git init
git add package.json pnpm-workspace.yaml tsconfig.base.json vitest.config.ts .gitignore packages apps
git commit -m "$(cat <<'EOF'
chore: scaffold pnpm TypeScript workspace for Jarvis V0

EOF
)"
```

If `git init` is not desired yet because remote naming is pending, still create a local repo for commits during implementation; do **not** `gh repo create` until auth + name are confirmed.

---

### Task 2: Core domain types and ports

**Files:**
- Create: `packages/core/src/types.ts`, `packages/core/src/errors.ts`, `packages/core/src/ports/*.ts`, `packages/core/src/ports/ports.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**
- Consumes: none
- Produces: exported types + port interfaces listed below

- [ ] **Step 1: Write failing test that ports module exports expected symbols**

```ts
import { describe, it, expectTypeOf } from "vitest";
import type { AgentAdapter, GitPort, GitHubPort, PersistencePort } from "./index.js";

describe("ports", () => {
  it("exposes adapter and infra ports as types", () => {
    expectTypeOf<AgentAdapter>().toHaveProperty("start");
    expectTypeOf<AgentAdapter>().toHaveProperty("resume");
    expectTypeOf<GitPort>().toHaveProperty("ensureFeatureBranch");
    expectTypeOf<GitPort>().toHaveProperty("refreshBaseBranch");
    expectTypeOf<GitPort>().toHaveProperty("ensureWorktree");
    expectTypeOf<GitHubPort>().toHaveProperty("ensureDraftFeaturePr");
    expectTypeOf<PersistencePort>().toBeObject();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run packages/core/src/ports/ports.test.ts`
Expected: FAIL (module/types missing)

- [ ] **Step 3: Implement types and ports**

`packages/core/src/types.ts` (essential excerpts - implement fully in code):

```ts
export type FeatureStatus =
  | "ready"
  | "running"
  | "needs_decision"
  | "awaiting_human_review"
  | "complete"
  | "failed"
  | "interrupted";

export type ExecutionStatus =
  | "created"
  | "running"
  | "blocked_on_decision"
  | "completed"
  | "failed"
  | "interrupted";

export type DecisionStatus = "pending" | "answered";
export type DecisionScope = "feature" | "project";

export type ProductFeatureStatus = "draft" | "approved";

export type AgentEvent =
  | { type: "execution_started"; message?: string }
  | { type: "progress"; message: string }
  | { type: "tool_activity"; message: string }
  | { type: "execution_completed"; summary?: string }
  | { type: "execution_failed"; error: string }
  | { type: "execution_interrupted"; reason: string };

export type ApprovedSpecification = {
  featureId: string;
  title: string;
  specVersion: number;
  body: string;
  productStatus: ProductFeatureStatus;
};

export type CallbackContext = {
  projectId: string;
  featureId: string;
  executionId: string;
  token: string;
};

export type AgentRun = {
  sessionRef: string;
  events: AsyncIterable<AgentEvent>;
};

export type RunnerIdentity = {
  pid: number;
  startedAtMs: number;
  fingerprint: string; // e.g. hash(pid + startedAtMs + executionId)
};
```

`packages/core/src/ports/agent.ts`:
```ts
import type {
  AgentRun,
  ApprovedSpecification,
  AnsweredDecisionView,
  CallbackContext,
} from "../types.js";

export type StartExecutionInput = {
  executionId: string;
  workspacePath: string;
  spec: ApprovedSpecification;
  agent: string;
  model: string;
  callbackContext: CallbackContext;
};

export type ResumeExecutionInput = {
  executionId: string;
  sessionRef: string;
  workspacePath: string;
  spec: ApprovedSpecification;
  answer: AnsweredDecisionView;
  callbackContext: CallbackContext;
};

export interface AgentAdapter {
  readonly kind: string;
  start(input: StartExecutionInput): Promise<AgentRun>;
  resume(input: ResumeExecutionInput): Promise<AgentRun>;
}
```

Also define `GitPort`, `GitHubPort` (no merge method), `LinearPort` (empty reserved), `ProjectWorkspacePort`, `PersistencePort` (repos façade), `ClockPort`, `IdPort` in sibling files. `GitHubPort.ensureDraftFeaturePr` return type must include `{ status: "skipped"; reason: "unauthenticated" | "unavailable"; detail: string }`.

Add `JarvisError` classes: `NotFoundError`, `ValidationError`, `ConflictError`, `StaleSpecError`, `AuthError`.

- [ ] **Step 4: Run tests and typecheck**

Run: `pnpm test && pnpm typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "$(cat <<'EOF'
feat(core): add domain types and infrastructure ports

EOF
)"
```

---

### Task 3: Feature and execution state machines (pure)

**Files:**
- Create: `packages/core/src/state/feature-machine.ts`, `packages/core/src/state/execution-machine.ts`, `packages/core/src/state/machines.test.ts`

**Interfaces:**
- Consumes: `FeatureStatus`, `ExecutionStatus` from Task 2
- Produces: `transitionFeature(state, event)`, `transitionExecution(state, event)` pure functions

- [ ] **Step 1: Write failing transition tests**

```ts
import { describe, it, expect } from "vitest";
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
    expect(() => transitionFeature("running", { type: "COMPLETE" })).toThrow();
  });
});

describe("execution machine", () => {
  it("keeps blocked_on_decision after answer until resume", () => {
    expect(
      transitionExecution("blocked_on_decision", { type: "DECISION_ANSWERED" }),
    ).toBe("blocked_on_decision");
    expect(
      transitionExecution("blocked_on_decision", { type: "RESUME_SUCCEEDED" }),
    ).toBe("running");
  });
});
```

Cover: failed/interrupted starts, reject illegal transitions, pending-decision exit treats as block not fail at orchestrator level (machine event `BLOCKED`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run packages/core/src/state/machines.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement minimal pure machines**

Throw `ConflictError` on illegal transitions. No I/O.

- [ ] **Step 4: Run tests**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/state
git commit -m "$(cat <<'EOF'
feat(core): add pure feature and execution state machines

EOF
)"
```

---

### Task 4: SQLite persistence + migrations

**Files:**
- Create: `packages/persistence/src/{db.ts,migrations.ts,index.ts,repos/*.ts}`, tests under `packages/persistence/src/**/*.test.ts`
- Modify: `packages/persistence/package.json` (depend on `@jarvis/core`, `better-sqlite3`)

**Interfaces:**
- Consumes: `PersistencePort` shapes from core
- Produces: `createSqlitePersistence(dbPath): PersistencePort`

Schema tables: `projects`, `features`, `executions` (include `runner_pid`, `runner_started_at_ms`, `runner_fingerprint`, `callback_token_hash`), `decisions`, `events`.

- [ ] **Step 1: Write failing migration/repo test using temp db**

```ts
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
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Expected: FAIL

- [ ] **Step 3: Implement migrations + repos**

Use `better-sqlite3`. Migrations run on open. Enforce one non-terminal execution in `executions.create` via query + conflict error (and/or partial unique index if practical).

- [ ] **Step 4: Run tests**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/persistence
git commit -m "$(cat <<'EOF'
feat(persistence): add SQLite schema, migrations, and repositories

EOF
)"
```

---

### Task 5: Project Workspace loader + decision file durability

**Files:**
- Create: `packages/persistence/src/workspace-fs.ts`, `packages/persistence/src/workspace-fs.test.ts`, `fixtures/project-workspace/reliq/**`
- Create fixture `features/TCG-200/metadata.toml` + `spec.md`

**Interfaces:**
- Consumes: `ProjectWorkspacePort` from core
- Produces: `createFsProjectWorkspace(): ProjectWorkspacePort` with `loadApprovedSpecification`, `writeFeatureDecision`

- [ ] **Step 1: Write failing tests for load + atomic decision write**

Assert:
- loads `specVersion` from metadata as authoritative
- rejects `draft` for execution load
- `writeFeatureDecision` uses temp+rename; if write fails, no answered marker (test by mocking/failing rename path or writing to read-only dir)

- [ ] **Step 2: Run tests - expect FAIL**

- [ ] **Step 3: Implement FS workspace**

Use `smol-toml` for `metadata.toml` / `config.toml`. Decision filenames: `ISO-ish_<shortId>.md` under `features/<id>/decisions/`.

- [ ] **Step 4: Run tests - expect PASS**

- [ ] **Step 5: Commit**

```bash
git add packages/persistence fixtures
git commit -m "$(cat <<'EOF'
feat(persistence): load Project Workspace specs and durable decisions

EOF
)"
```

---

### Task 6: Project resolution

**Files:**
- Create: `packages/core/src/project-resolution.ts`, `packages/core/src/project-resolution.test.ts`

**Interfaces:**
- Consumes: global config shape `{ defaultProject?: string }`
- Produces: `resolveProjectId({ flag, defaultProject }): string` throwing if unresolved

- [ ] **Step 1: Write tests** - flag wins; else default; else throw
- [ ] **Step 2: Run - FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run - PASS**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(core): resolve project via explicit flag then default

EOF
)"
```

---

### Task 7: Decision request + answer APIs (core)

**Files:**
- Create: `packages/core/src/orchestrator/decisions.ts`, tests with in-memory fakes implementing `PersistencePort` + `ProjectWorkspacePort`
- Modify: `packages/core/src/orchestrator.ts` (begin façade)

**Interfaces:**
- Consumes: persistence + workspace ports, state machines
- Produces:
  - `requestDecision(deps, { callbackContext fields from env validation, type, question, why, options?, recommendation?, repoContext? })`
  - `answerDecision(deps, { projectId, featureId, decisionId?, answer })`

Behavior:
- `requestDecision` requires execution `running`, matching token hash, no existing pending decision → write pending SQLite decision → transition execution `blocked_on_decision`, feature `needs_decision` → append event → invalidate callback token for further asks
- `answerDecision` ordering: validate pending → durable workspace file → SQLite answered → event → success; states remain `needs_decision` / `blocked_on_decision`

- [ ] **Step 1: Write failing unit tests with in-memory fakes** covering happy path + auth failures + double pending reject + durable-write-failure does not mark answered
- [ ] **Step 2: Run - FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run - PASS**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(core): implement jarvis ask and answer decision flows

EOF
)"
```

---

### Task 8: GitPort implementation + fakes

**Files:**
- Create: `apps/cli/src/infra/git-port.ts`, `apps/cli/src/infra/git-port.test.ts`
- Create: `packages/core/src/testing/fake-git.ts` for orchestrator tests

**Interfaces:**
- Consumes: `GitPort`
- Produces: real git via `child_process`; fake for tests

Real impl must:
- `refreshBaseBranch({ repoPath, baseBranch, remote })` → `{ baseSha }`:
  - fetch remote
  - fail clearly if local base has uncommitted changes
  - fail clearly if local base has diverged / cannot fast-forward cleanly
  - fast-forward local base to `origin/<baseBranch>` when safe
  - never hard-reset, never discard human work, never force-push
- `ensureFeatureBranch` create from the **resolved baseSha** if missing; if exists, validate ownership via jarvis marker; never reset tip
- never reset existing feature branch tip to discard agent work
- `ensureWorktree` under `worktreeRoot/project/featureId` only (one worktree per feature)
- `ensureUpstream` push without `--force`; return soft failure info

V0 ownership validation (minimal): on create, write `.jarvis/feature.json` on the feature branch with `{ featureId, projectId }` and validate that file on adopt.

Isolation: two features must get different branch names and different worktree paths; agents must never share CWD.

- [ ] **Step 1: Tests on temp git repo** - refreshBaseBranch fast-forward; dirty base fails; diverged base fails; create branch from exact baseSha + worktree; refuse reset; refuse unmarked foreign branch; second feature gets distinct worktree
- [ ] **Step 2: FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: PASS**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(cli): implement GitPort with safe branch and worktree lifecycle

EOF
)"
```

---

### Task 9: GitHubPort soft-fail + merge surface guard

**Files:**
- Create: `apps/cli/src/infra/github-port.ts`, `apps/cli/src/infra/github-port.test.ts`, `packages/core/src/ports/github.merge-guard.test.ts`

**Interfaces:**
- Consumes: `GitHubPort`
- Produces: impl that runs `gh`; skips on auth failure; **no merge method**; draft PR base = configured project base branch (not hard-coded `main`)

- [ ] **Step 1: Write tests**

```ts
import { describe, it, expect } from "vitest";
import { GitHubPort } from "@jarvis/core";
import fs from "node:fs";

describe("GitHubPort surface", () => {
  it("has no merge-to-main method", () => {
    const keys = Object.keys(
      Object.getOwnPropertyDescriptors(
        // use the interface object / impl prototype checklist in test file comments
        {} as GitHubPort,
      ),
    );
    // Stronger check: scan packages/core/src/ports/github.ts source
    const src = fs.readFileSync(
      new URL("../../ports/github.ts", import.meta.url),
      "utf8",
    );
    expect(src).not.toMatch(/merge/i);
  });
});
```

Also unit-test github-port with mocked `execFile` returning auth error → `{ status: "skipped", reason: "unauthenticated" }`.

- [ ] **Step 2: FAIL then implement soft-fail `ensureDraftFeaturePr`**
- [ ] **Step 3: PASS**
- [ ] **Step 4: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(cli): add GitHubPort draft PR helper with auth soft-fail

EOF
)"
```

---

### Task 10: Fake AgentAdapter + foreground runner + start/resume/complete

**Files:**
- Create: `packages/core/src/testing/fake-agent.ts`, `packages/core/src/runner.ts`, `packages/core/src/reconcile.ts`, `packages/core/src/orchestrator.ts`, orchestrator tests
- Create: process liveness helper port `ProcessLivenessPort` in core; impl in `apps/cli/src/infra/process-liveness.ts`

**Interfaces:**
- Consumes: all ports
- Produces:
  - `startFeatureExecution`
  - `resumeFeatureExecution`
  - `completeFeature`
  - `reconcileProject` / `reconcileAll`
  - `ForegroundRunner.run(agentRun, onIdentity)`

`FakeAgentAdapter`:
- `start` returns `sessionRef: "fake-session-1"` and events that eventually complete OR a mode that shells out to `jarvis ask` via injected callback function for integration tests
- `resume` requires same sessionRef and emits completion after injecting answer into event stream

Runner must persist `RunnerIdentity` when child starts; clear on terminal states.

Reconcile rules per spec section 11.

`startFeatureExecution` sequencing (mandatory before agent launch):
1. refreshBaseBranch → baseSha
2. ensureFeatureBranch from that SHA
3. ensureWorktree (dedicated path)
4. persist base_branch + base_sha on execution
5. only then adapter.start with workspace = that worktree

- [ ] **Step 1: Write failing orchestrator tests** (in-memory persistence + fake git + fake github skipped + fake agent): start → running; ask path; answer≠running; resume→running; complete; stale specVersion resume throws `StaleSpecError`; duplicate non-terminal start throws; **assert refreshBaseBranch called before ensureFeatureBranch and before agent.start**; persist baseSha on execution
- [ ] **Step 2: FAIL**
- [ ] **Step 3: Implement orchestrator + runner + reconcile**
- [ ] **Step 4: PASS**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(core): orchestrate start, resume, complete, and reconcile

EOF
)"
```

---

### Task 11: End-to-end fake-adapter integration test (V0 gate)

**Files:**
- Create: `packages/core/src/integration/v0-lifecycle.integration.test.ts` (or `apps/cli/src/integration/...` if easier with real git temp repo)

**Interfaces:**
- Consumes: compose a test composition root with fake agent + real temp git + fs workspace + sqlite
- Produces: required V0 completion proof

- [ ] **Step 1: Write the full lifecycle integration test**

Sequence:
1. Create temp Project Workspace with approved TCG-200 v1
2. Create temp git repo with `main`
3. `startFeatureExecution`
4. Assert branch + worktree exist
5. Drive fake agent to call `requestDecision` with valid callback context
6. Assert feature `needs_decision`, execution `blocked_on_decision`
7. `answerDecision` → durable file exists; still needs_decision
8. `resumeFeatureExecution` → running then completed → feature `awaiting_human_review`
9. `completeFeature` → `complete`
10. Assert GitHubPort type/source still has no merge; orchestrator API object has no merge function

Also cover GitHub skipped path separately.

- [ ] **Step 2: Run - FAIL until wired**
- [ ] **Step 3: Fix gaps until PASS**
- [ ] **Step 4: Commit**

```bash
git commit -am "$(cat <<'EOF'
test: prove V0 lifecycle with fake agent and no merge path

EOF
)"
```

---

### Task 12: Cursor adapter

**Files:**
- Create: `packages/adapters-cursor/src/cursor-adapter.ts`, `parse-events.ts`, tests with fake `spawn`

**Interfaces:**
- Consumes: `AgentAdapter`, `StartExecutionInput`, `ResumeExecutionInput`, `CallbackContext`
- Produces: `createCursorAgentAdapter({ exec, agentBin }): AgentAdapter`

- [ ] **Step 1: Tests** - start calls create-chat then print/resume with workspace; maps callbackContext to env; resume reuses sessionRef; parses fixture stdout into `AgentEvent`s; never imports from persistence
- [ ] **Step 2: FAIL**
- [ ] **Step 3: Implement** (spawn `agent` CLI; do not use Cursor `--worktree`)
- [ ] **Step 4: PASS**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(adapters-cursor): implement Cursor AgentAdapter

EOF
)"
```

---

### Task 13: CLI composition root, commands, renderer

**Files:**
- Create: `apps/cli/src/{main.ts,compose.ts,render.ts,commands/*.ts}`, `package.json` bin `jarvis`

**Interfaces:**
- Consumes: core orchestrator APIs + concrete infra
- Produces: CLI commands mapping 1:1 to APIs

Commands: `start`, `status`, `show`, `answer`, `resume`, `complete`, `history`, `ask`

`compose.ts` loads `~/.jarvis/config.toml` (or `JARVIS_HOME`), opens sqlite, wires ports, returns `{ api }`.

`ask` command reads trusted env (`JARVIS_PROJECT`, `JARVIS_FEATURE_ID`, `JARVIS_EXECUTION_ID`, `JARVIS_CALLBACK_TOKEN`) - not user `--feature`.

Renderer: map `AgentEvent` → pleasant engineering-manager lines (feature, phase, progress). No raw dump default; optional `--verbose` later (skip in V0 unless trivial).

- [ ] **Step 1: Write CLI smoke tests** invoking command handlers with fake api
- [ ] **Step 2: Implement compose + commands**
- [ ] **Step 3: Manual `pnpm --filter @jarvis/cli exec node dist/main.js status` once built**
- [ ] **Step 4: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(cli): wire composition root and operational commands

EOF
)"
```

---

### Task 14: Orchestration REPL

**Files:**
- Create: `apps/cli/src/repl.ts`, `apps/cli/src/repl.test.ts`
- Modify: `main.ts` so bare `jarvis` enters REPL

**Interfaces:**
- Consumes: same API as commands
- Produces: interactive loop recognizing: `status`, `show <id>`, `start <id>`, `answer ...`, `resume <id>`, `complete <id>`, `history <id>`, `help`, `exit`

- [ ] **Step 1: Unit test parser/dispatch table**
- [ ] **Step 2: Implement REPL**
- [ ] **Step 3: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat(cli): add orchestration REPL as primary UX

EOF
)"
```

---

### Task 15: README + local setup docs

**Files:**
- Create: `README.md`
- Modify: `.gitignore` if needed

**Content (keep short):**
- What Jarvis V0 is / is not
- Install: `pnpm install`, `pnpm test`
- Configure `~/.jarvis/config.toml` + project workspace
- Commands + REPL
- Human-only merge note
- `gh auth` soft-fail note
- Link to design spec

- [ ] **Step 1: Write README**
- [ ] **Step 2: Commit**

```bash
git commit -am "$(cat <<'EOF'
docs: add Jarvis V0 README and setup notes

EOF
)"
```

---

### Task 16: GitHub repository boundary (conditional)

**Files:** none required in app code

- [ ] **Step 1: Check `gh auth status`**
- [ ] **Step 2: If invalid, stop and report** - local git commits remain; do not invent remote
- [ ] **Step 3: If valid, confirm repo name with user** (suggested: `jarvis` under personal account)
- [ ] **Step 4: Only after confirmation:** `gh repo create <name> --private --source=. --remote=origin` (or public if user says) and push

Do not push if auth or name is missing.

---

### Task 17: Safe base refresh + dedicated worktree isolation (spec gap follow-up)

> Added after design amendment: base refresh before branch/worktree; project base may be `dev`; persist `base_sha`; never share worktrees across features. Tasks 8–11 may already exist without this - implement as a focused follow-up.

**Files:**
- Modify: `packages/core/src/ports/git.ts` - add `refreshBaseBranch`
- Modify: `apps/cli/src/infra/git-port.ts` + tests
- Modify: `packages/core/src/testing/fake-git.ts`
- Modify: persistence schema/repos for `base_branch` / `base_sha` on executions (migration)
- Modify: `packages/core/src/orchestrator/lifecycle.ts` - call refresh before branch/worktree; refuse agent start if refresh fails; persist base metadata
- Modify: integration tests - base branch `dev` (or configurable); assert agent workspace isolation; two-feature distinct worktrees

**Behavior:**
- fetch + safe fast-forward only
- fail on dirty or diverged local base
- never hard-reset / force-push
- feature branch created from resolved base SHA on first create
- PR base = configured defaultBranch
- no agent planning until refresh → branch → worktree succeed

- [ ] **Step 1: Failing tests for refresh / dirty / diverge / ordering / base_sha persistence / two-feature isolation**
- [ ] **Step 2: Implement port + git + orchestrator + migration**
- [ ] **Step 3: Update fixtures (`defaultBranch = "dev"` for reliq sample)
- [ ] **Step 4: Full `pnpm test` green**
- [ ] **Step 5: Commit**

```bash
git commit -am "$(cat <<'EOF'
feat: refresh configured base branch before feature worktree isolation

EOF
)"
```

---

## Plan self-review

### Spec coverage

| Spec area | Task(s) |
|-----------|---------|
| Package boundaries / composition root | 1, 13 |
| Core ports only / no infra imports | 2, 12, 13 |
| Project Workspace + specVersion | 5, 10 |
| State machines answer≠resume | 3, 7, 10 |
| Persistence + events + runner identity | 4, 10 |
| Decision durability ordering | 5, 7 |
| jarvis ask trusted callback | 7, 13 |
| Git worktree + branch safety | 8, 17 |
| Safe base refresh + base_sha + isolation | 17 |
| GitHub draft PR soft-fail / no merge | 9, 11 |
| Cursor adapter | 12 |
| CLI + REPL | 13, 14 |
| Reconcile / recovery_required | 10 |
| Fake-adapter V0 gate test | 11, 17 |
| Deferred scope not built | Global constraints |
| gh repo create boundary | 16 |

### Placeholder scan

No TBD/TODO steps. Concrete files, commands, and interfaces specified. Exact Cursor spawn flags refined during Task 12 against `agent --help` on the machine (create-chat, `--print`, `--resume`, `--workspace`, `--model`) - behavior locked by adapter tests with fake spawn.

### Type consistency

- `AgentRun.sessionRef` used by orchestrator persist + resume
- `CallbackContext` structured in core; env mapping only in Cursor adapter + ask command
- Feature/execution status unions shared across machines, persistence, orchestrator
- `GitHubPort` has no merge method; guarded in Task 9/11
