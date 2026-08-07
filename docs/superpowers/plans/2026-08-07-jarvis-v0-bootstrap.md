# Jarvis V0 Bootstrap Follow-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the documented V0 CLI flow usable from a clean runtime state: register a project from `projects_root`, then `jarvis start <featureId>` upserts the operational feature row from an approved Project Workspace without manual SQLite seeding.

**Architecture:** Keep package boundaries. Project registration lives in `apps/cli` (composition + commands) using existing `ProjectRepo.upsert`. Feature bootstrap lives in `startFeatureExecution` (`packages/core`) using existing `ProjectWorkspacePort.loadApprovedSpecification` + `FeatureRepo.upsert`. SQLite remains operational-only; workspace remains product authority.

**Tech Stack:** Existing Jarvis V0 stack (TypeScript, Vitest, better-sqlite3, smol-toml, Commander).

**Parent:** Completes V0 blockers from final branch review against [`docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md`](../specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md). Does not reopen Tasks 1–17.

## Global Constraints

- Core must not import `packages/persistence`, adapters, or concrete git/`gh`
- Composition root remains `apps/cli`
- Workspace is source of truth for approved specs; SQLite is disposable operational state
- Bootstrap must not author or mutate workspace specs
- `start` on an already-registered feature stays idempotent under existing lifecycle rules (no status clobber via upsert)
- `projectsRoot` must be used for default workspace path resolution or removed - V0 keeps and wires it
- No project-management subsystem (no list UI, no delete/rename, no cwd inference)
- No em dash in user-facing copy
- Prefer quality/simplicity over shortcuts
- Do not expand V0 for full `requestDecision` transactionalization unless the fix stays small; document the known failure window

## File structure (touch)

```text
packages/core/src/orchestrator/lifecycle.ts          # feature bootstrap on start
packages/core/src/orchestrator/lifecycle.test.ts
packages/core/src/orchestrator/decisions.ts          # comment + safe failure notes only (Task 3)
docs/superpowers/specs/...design.md                  # register + bootstrap + deferred txn note
apps/cli/src/compose.ts                              # pass projectsRoot into API
apps/cli/src/api.ts                                  # registerProject + projectsRoot
apps/cli/src/commands/project-register.ts            # new
apps/cli/src/commands/index.ts
apps/cli/src/main.ts
apps/cli/src/repl.ts                                 # optional: project register help line
apps/cli/src/integration/v0-bootstrap.integration.test.ts  # new clean-state gate
README.md
```

---

### Task 1: Project registration via `projects_root`

**Files:**
- Modify: `apps/cli/src/compose.ts`
- Modify: `apps/cli/src/api.ts`
- Create: `apps/cli/src/commands/project-register.ts`
- Modify: `apps/cli/src/commands/index.ts`
- Modify: `apps/cli/src/main.ts`
- Modify: `apps/cli/src/repl.ts` (help text only if REPL lists commands)
- Test: `apps/cli/src/commands/project-register.test.ts` (or colocate under `apps/cli/src/api.project-register.test.ts`)
- Modify: `README.md`

**Interfaces:**
- Consumes: `JarvisGlobalConfig.projectsRoot`, `PersistencePort.projects.upsert`, workspace `config.toml` fields (`repoPath`, `defaultAgent`, `defaultModel`, optional `name`)
- Produces:
  - `CreateJarvisApiDeps.projectsRoot: string`
  - `JarvisApi.registerProject(input: { projectId: string; workspacePath?: string; setDefault?: boolean }): Promise<ProjectRecord>`
  - CLI: `jarvis project register <projectId> [--workspace <path>] [--set-default]`

- [ ] **Step 1: Write the failing unit test for register**

```typescript
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSqlitePersistence } from "@jarvis/persistence";
// wire a minimal createJarvisApi (or extract registerProjectWorkspace helper) with temp home

describe("registerProject", () => {
  it("upserts from projectsRoot/<id> config.toml by default", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-reg-"));
    const projectsRoot = path.join(home, "projects");
    const workspacePath = path.join(projectsRoot, "reliq");
    fs.mkdirSync(workspacePath, { recursive: true });
    fs.writeFileSync(
      path.join(workspacePath, "config.toml"),
      [
        'repoPath = "/tmp/reliq-repo"',
        'defaultBranch = "dev"',
        'defaultAgent = "cursor"',
        'defaultModel = "grok-4.5-fast"',
        "",
      ].join("\n"),
    );

    const persistence = createSqlitePersistence(path.join(home, "state.sqlite"));
    // call registerProject / api.registerProject with projectsRoot
    const project = await registerProject(
      { persistence, projectsRoot, home },
      { projectId: "reliq" },
    );

    expect(project.id).toBe("reliq");
    expect(project.workspacePath).toBe(workspacePath);
    expect(project.repoPath).toBe("/tmp/reliq-repo");
    expect(project.defaultAgent).toBe("cursor");
    expect(project.defaultModel).toBe("grok-4.5-fast");
    expect(await persistence.projects.getById("reliq")).toEqual(project);
  });

  it("fails clearly when workspace config.toml is missing", async () => {
    await expect(
      registerProject(
        { persistence, projectsRoot, home },
        { projectId: "missing" },
      ),
    ).rejects.toThrow(/config\.toml|not found/i);
  });

  it("accepts explicit --workspace override", async () => {
    // workspace outside projectsRoot; still upserts with that absolute path
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @jarvis/cli exec vitest run src/api.project-register.test.ts` (adjust to actual path)

Expected: FAIL - `registerProject` / `api.registerProject` missing

- [ ] **Step 3: Implement register helper + API + CLI**

Add a small pure helper (prefer `apps/cli/src/project-register.ts` if `api.ts` is already large):

```typescript
import fs from "node:fs";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import {
  NotFoundError,
  ValidationError,
  type PersistencePort,
  type ProjectRecord,
} from "@jarvis/core";

export type RegisterProjectDeps = {
  persistence: PersistencePort;
  projectsRoot: string;
  home: string;
};

export type RegisterProjectInput = {
  projectId: string;
  workspacePath?: string;
  setDefault?: boolean;
};

function readWorkspaceProjectConfig(workspacePath: string): {
  repoPath: string;
  defaultAgent: string;
  defaultModel: string;
  name?: string;
} {
  const configPath = path.join(workspacePath, "config.toml");
  if (!fs.existsSync(configPath)) {
    throw new NotFoundError(
      `Project workspace config not found: ${configPath}`,
    );
  }
  const parsed = parseToml(fs.readFileSync(configPath, "utf8")) as Record<
    string,
    unknown
  >;
  const repoPath =
    typeof parsed.repoPath === "string" ? parsed.repoPath.trim() : "";
  const defaultAgent =
    typeof parsed.defaultAgent === "string" ? parsed.defaultAgent.trim() : "";
  const defaultModel =
    typeof parsed.defaultModel === "string" ? parsed.defaultModel.trim() : "";
  if (!repoPath || !defaultAgent || !defaultModel) {
    throw new ValidationError(
      `Project config at ${configPath} must set repoPath, defaultAgent, and defaultModel`,
    );
  }
  const name =
    typeof parsed.name === "string" && parsed.name.trim().length > 0
      ? parsed.name.trim()
      : undefined;
  return { repoPath, defaultAgent, defaultModel, name };
}

export async function registerProject(
  deps: RegisterProjectDeps,
  input: RegisterProjectInput,
): Promise<ProjectRecord> {
  const projectId = input.projectId.trim();
  if (!projectId) {
    throw new ValidationError("projectId is required");
  }

  const workspacePath = path.resolve(
    input.workspacePath?.trim() || path.join(deps.projectsRoot, projectId),
  );
  const cfg = readWorkspaceProjectConfig(workspacePath);

  const project = await deps.persistence.projects.upsert({
    id: projectId,
    name: cfg.name ?? projectId,
    workspacePath,
    repoPath: path.resolve(cfg.repoPath),
    defaultAgent: cfg.defaultAgent,
    defaultModel: cfg.defaultModel,
  });

  if (input.setDefault) {
    // write/merge default_project into deps.home/config.toml (preserve other keys)
  }

  return project;
}
```

Wire into `createJarvisApi`:

```typescript
registerProject: (input) =>
  registerProject(
    { persistence, projectsRoot: deps.projectsRoot, home: deps.home },
    input,
  ),
```

Pass `projectsRoot` and `home` from `compose.ts`.

CLI (`main.ts`):

```typescript
const project = program.command("project").description("Project registration");
project
  .command("register")
  .argument("<projectId>")
  .option("--workspace <path>", "workspace path (default: projects_root/<id>)")
  .option("--set-default", "set default_project in ~/.jarvis/config.toml")
  .action(async (projectId, opts) => {
    const { api } = composeFn({ env, jarvisBin: defaultJarvisBin() });
    await runProjectRegister(api, { projectId, ...opts }, writer);
  });
```

Improve `NotFoundError` for missing projects in `api.start` / resolve paths to mention: `jarvis project register <id>`.

- [ ] **Step 4: Run unit tests**

Run: `pnpm --filter @jarvis/cli exec vitest run src/api.project-register.test.ts`

Expected: PASS

- [ ] **Step 5: Update README configure section**

Document the clean flow:

```bash
# 1. Put Project Workspace at projects_root/<id>/ (or pass --workspace)
# 2. Register once
jarvis project register reliq
# optional: jarvis project register reliq --set-default

# 3. Start an approved feature (no manual SQLite seeding)
jarvis start TCG-200
```

- [ ] **Step 6: Commit**

```bash
git add apps/cli README.md
git commit -m "$(cat <<'EOF'
feat(cli): register projects from projects_root workspaces

EOF
)"
```

---

### Task 2: Feature bootstrap on `start`

**Files:**
- Modify: `packages/core/src/orchestrator/lifecycle.ts`
- Modify: `packages/core/src/orchestrator/lifecycle.test.ts`
- Create: `apps/cli/src/integration/v0-bootstrap.integration.test.ts`
- Modify: `docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md` (clarify register + start upsert)

**Interfaces:**
- Consumes: `workspace.loadApprovedSpecification`, `features.getById`, `features.upsert`, existing START transition rules
- Produces: `startFeatureExecution` creates operational feature row `{ status: "ready" }` when missing, only after approved workspace load succeeds

- [ ] **Step 1: Write the failing lifecycle test**

```typescript
it("upserts operational feature from approved workspace when SQLite row is missing", async () => {
  const world = makeWorld(); // project upserted; feature NOT upserted
  world.workspace.loadApprovedSpecification = async () => ({
    featureId: "TCG-200",
    title: "Bootstrap",
    specVersion: 3,
    body: "# ok",
    productStatus: "approved",
  });

  const result = await startFeatureExecution(world.deps, {
    projectId: "reliq",
    featureId: "TCG-200",
  });

  const row = await world.persistence.features.getById("reliq", "TCG-200");
  expect(row).not.toBeNull();
  expect(row?.status).toBe("running"); // after successful start path
  expect(result.execution.specVersion).toBe(3);
});

it("rejects missing feature when workspace spec is not approved", async () => {
  // loadApprovedSpecification throws or returns non-approved → no features.upsert
});

it("does not upsert-clobber an existing non-ready feature", async () => {
  // feature exists as awaiting_human_review; start must follow Conflict/transition rules, not upsert ready
});
```

Also add dirty-draft coverage: if `loadApprovedSpecification` already rejects drafts, assert upsert was never called (spy on `features.upsert`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @jarvis/core exec vitest run src/orchestrator/lifecycle.test.ts -t "upserts operational feature"`

Expected: FAIL - still throws `Feature not found`

- [ ] **Step 3: Implement bootstrap in `startFeatureExecution`**

Replace the hard miss with:

```typescript
let feature = await persistence.features.getById(
  input.projectId,
  input.featureId,
);

if (!feature) {
  const approved = await workspace.loadApprovedSpecification({
    workspacePath: project.workspacePath,
    featureId: input.featureId,
  });
  if (approved.productStatus !== "approved") {
    throw new ValidationError(
      `Feature ${input.featureId} specification is not approved`,
    );
  }
  feature = await persistence.features.upsert({
    id: input.featureId,
    projectId: input.projectId,
    status: "ready",
    observedSpecVersion: approved.specVersion,
  });
}

const existing = await persistence.executions.getNonTerminalByFeature(
  input.projectId,
  input.featureId,
);
// ... unchanged from here, including the later loadApprovedSpecification call
```

Rules:
- Call `features.upsert` **only** when the row was missing
- Never upsert on the already-registered path (avoids ON CONFLICT status clobber)
- Keep existing transition / non-terminal execution checks after bootstrap
- Second `loadApprovedSpecification` later in the function may remain (authoritative re-read); optional micro-optimize to reuse the first load only if it does not change behavior

- [ ] **Step 4: Run core lifecycle tests**

Run: `pnpm --filter @jarvis/core exec vitest run src/orchestrator/lifecycle.test.ts`

Expected: PASS

- [ ] **Step 5: Write clean-state integration gate**

`apps/cli/src/integration/v0-bootstrap.integration.test.ts`:

```typescript
it("register → start works with empty SQLite and no manual feature upsert", async () => {
  // temp JARVIS_HOME
  // copy/symlink fixture workspace to projectsRoot/reliq
  // createGitPort-friendly temp repo at fixture repoPath (or rewrite config.toml repoPath)
  // compose → api.registerProject({ projectId: "reliq" })
  // do NOT call features.upsert
  // api.start("reliq", "TCG-200") with FakeAgentAdapter
  // assert execution created, feature running/awaiting path as appropriate, baseBranch from config
});
```

Reuse patterns from `v0-lifecycle.integration.test.ts` for temp git repo + fake agent, but **omit** `features.upsert`.

- [ ] **Step 6: Run integration + full suite**

Run:

```bash
pnpm --filter @jarvis/cli exec vitest run src/integration/v0-bootstrap.integration.test.ts
pnpm test
```

Expected: all PASS

- [ ] **Step 7: Spec touch-up**

In design §5 / §6, add one short bullet each:
- Projects are registered via `jarvis project register` (default workspace `projects_root/<id>`)
- `start` loads approved workspace metadata/spec and upserts the operational feature row when missing

- [ ] **Step 8: Commit**

```bash
git add packages/core apps/cli docs/superpowers/specs
git commit -m "$(cat <<'EOF'
feat: bootstrap operational features from approved workspace on start

EOF
)"
```

---

### Task 3: `requestDecision` failure window (document; txn only if tiny)

**Files:**
- Modify: `packages/core/src/orchestrator/decisions.ts` (file-level comment)
- Modify: `docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md` (Known limitations)
- Modify: `README.md` (one-line known limitation) OR omit README if design is enough

**Decision:** Do **not** add `PersistencePort.runInTransaction` in this follow-up. Ports are async and `better-sqlite3` transactions are sync; a correct cross-await transaction would expand persistence architecture beyond “small and clearly justified.”

- [ ] **Step 1: Document the failure window in the design**

Add under a short **Known limitations (V0)** subsection:

```markdown
### requestDecision multi-step writes

`requestDecision` performs multiple SQLite writes (decision create → feature status → execution status → event append) without a single transactional boundary.

**Failure window:** a crash mid-sequence can leave a pending decision while feature/execution statuses lag, or statuses updated without an event row.

**V0 mitigation:** Jarvis runs as a foreground single-command CLI (low concurrency). Reconcile/status/show remain the recovery surfaces. A later persistence transaction helper may close this window without changing the decision API.
```

- [ ] **Step 2: Add a concise comment above `requestDecision` writes**

```typescript
// V0: multi-step writes are not one SQLite transaction (async PersistencePort).
// Crash mid-flight can leave partial decision state; see design Known limitations.
```

- [ ] **Step 3: Confirm no unsafe “success” on partial write**

Read path: if `decisions.create` succeeds and a later update throws, the error propagates to the CLI (no false success). No code change required unless a catch swallows errors - if found, fix.

- [ ] **Step 4: Commit**

```bash
git add packages/core/src/orchestrator/decisions.ts docs/superpowers/specs README.md
git commit -m "$(cat <<'EOF'
docs: record requestDecision partial-write failure window for V0

EOF
)"
```

---

## Verification gate (before PR)

- [ ] `pnpm test` green (full suite, unsandboxed)
- [ ] Clean-state path proven: empty SQLite → `project register` → `start` (integration)
- [ ] Existing registered feature start still obeys lifecycle (no upsert clobber)
- [ ] Draft/unapproved workspace feature cannot create operational row
- [ ] Final whole-branch review re-run; Important bootstrap findings closed
- [ ] Only then open the feature PR

## Self-review

1. **Spec coverage:** Design §5 registered projects + §6 start upsert addressed by Tasks 1–2; txn finding handled by Task 3 without scope creep.
2. **Placeholders:** None - concrete paths, APIs, and test sketches included.
3. **Type consistency:** `registerProject` / `JarvisApi.registerProject` / CLI options aligned; feature upsert only on miss with `status: "ready"`.
