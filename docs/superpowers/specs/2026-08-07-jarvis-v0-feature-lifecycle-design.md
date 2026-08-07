# Jarvis V0: Feature Lifecycle + One Agent Adapter

**Date:** 2026-08-07  
**Status:** Approved design spec (ready for implementation planning)  
**Scope:** Prove one end-to-end feature orchestration loop. Not the full control plane.

## 1. Purpose

Jarvis is a local-first developer orchestration system. Long term it is a product/engineering control plane for AI coding agents. V0 proves the **orchestration engine** only:

- Load an approved feature specification from a Project Workspace
- Create/reuse a feature branch from a freshly refreshed configured base branch, with a dedicated Jarvis-managed worktree (never shared across features/agents)
- Create/reuse a draft feature PR when GitHub is available; soft-fail GitHub integration when authentication/remote access is unavailable
- Launch one coding-agent adapter (Cursor Agent CLI)
- Support structured `NEEDS_DECISION` via `jarvis ask`
- Persist and answer decisions; resume the same agent session
- Distinguish execution completion from feature completion
- Never merge feature → main

V0 does **not** include Product Brain brainstorming, Control Room UI, child tickets/PRs, Linear sync, or multi-provider routing.

## 2. Authority hierarchy

```text
Human
  → Jarvis (product authority + orchestration)
    → Feature Lead Agent (via AgentAdapter)
      → (future) Worker / Review Agents
```

| Role | Owns | Must not |
|------|------|----------|
| Human | Final product approval; answers to escalated decisions; feature → main merge | Be required to drive provider CLIs for normal workflow |
| Jarvis | Lifecycle; holding/consuming Project Workspace product authority; decision routing; git/GitHub feature boundary | Merge feature → main; invent or silently redefine product intent; treat coding-repo discoveries as requirements |
| Coding agent | How to implement within approved intent | Change scope/requirements without `jarvis ask` |

**Product vs code separation:** Coding agents may inspect the target repository to determine *how*. Jarvis owns *what* and *why*. Repository convenience must not silently redefine requirements. Decisions that may alter user-visible behavior, scope, requirements, information architecture, or prior product decisions must surface as structured decision requests.

## 3. Long-term vs V0 architecture

### Long-term shape

```text
Human
  ↕
Jarvis Product Brain          (interactive product partner)
  ↓
Approved Feature Specification
  ↓
Jarvis Orchestrator
  ↓
AgentAdapter
  ↓
Coding Agent CLI (Cursor / Claude / Codex / …)
```

### V0 shape (bottom half only)

```text
Human
  ↕
Jarvis CLI / orchestration REPL
  ↓
Approved Feature Specification  (manually authored in Project Workspace)
  ↓
Jarvis Orchestrator
  ↓
AgentAdapter (Cursor only)
  ↓
Cursor Agent CLI
```

**Critical boundary:** The orchestrator must not know where an approved feature specification originated (manual Markdown today; Product Brain later; other generators later). It only consumes an approved specification.

## 4. System boundaries and source of truth

### Four truth domains

| Domain | Owns | V0 location | Must not own |
|--------|------|-------------|--------------|
| Jarvis application | Orchestration code, ports, adapters | This git repository | Project authority, secrets, machine runtime state |
| **Project Workspace** | Project config, approved feature specs, durable feature-scoped decisions, later promoted project knowledge | Configurable; default `~/.jarvis/projects/<name>/` | Runtime session IDs as authority |
| Runtime state | Orchestration status, executions, pending decisions, events, adapter handles | `~/.jarvis/state.sqlite` + global config | Canonical product intent |
| Target code repository | Implementation only | Registered `repoPath` | Product requirements |

**Hard principle:** Runtime state is disposable. Project authority is durable. If SQLite disappears, execution history and live session continuity may be lost; approved specifications and durable feature decision records must remain.

### Package structure (Approach 2: small workspace)

```text
jarvis/
  apps/cli                 # composition root: args, REPL, UX, wires concrete deps into core
  packages/core            # state machines, orchestrator, ports/contracts only
  packages/adapters-cursor # implements AgentAdapter (Cursor Agent CLI)
  packages/persistence     # implements core persistence/repository ports (SQLite)
```

**Dependency rule:** `packages/core` defines orchestration logic and ports/interfaces. It must **not** import concrete Cursor, SQLite, git, or `gh` implementations. Infrastructure packages implement contracts owned by core. `apps/cli` is the composition root that imports core + concrete implementations and injects them.

```mermaid
flowchart TB
  CLI[apps/cli composition root]
  Core[packages/core ports and orchestrator]
  Persist[packages/persistence]
  Cursor[packages/adapters-cursor]
  GitImpl[Git/GitHub infra wired by CLI]
  CLI --> Core
  CLI --> Persist
  CLI --> Cursor
  CLI --> GitImpl
  Persist -.->|implements ports| Core
  Cursor -.->|implements AgentAdapter| Core
  GitImpl -.->|implements GitPort GitHubPort| Core
```

- **cli:** thin UX + **composition root** (wires persistence, Cursor adapter, Git/GitHub impls into core)
- **core:** feature/execution machines, orchestration, ports/contracts, project resolution, ask/answer - **no concrete infra imports**
- **adapters-cursor:** Cursor-specific start/resume/session/output translation → normalized events
- **persistence:** SQLite schema/repos/migrations implementing core repository ports

Git/GitHub implementations may stay lightweight in V0 (e.g. modules under `apps/cli` or a small infra folder) as long as concrete process/git/`gh` behavior stays outside orchestration logic and is injected through `GitPort` / `GitHubPort`. They do not need separate packages. Linear is a reserved port only.

### Primary UX

- **Primary surface:** interactive `jarvis` orchestration REPL (engineering-manager tone)
- **Secondary:** operational commands for scripting/recovery (`start`, `status`, `show`, `answer`, `resume`, `complete`, `history`, …)
- **Agent callback:** `jarvis ask` (not a human-primary workflow)

Jarvis CLI is the product surface. Cursor/Claude/Codex are execution backends. Humans should not need to run `agent --resume` or manage provider session IDs. A future Control Room sits on the same core APIs/state.

V0 REPL is an **orchestration REPL**, not Product Brain. Specs remain authored outside Jarvis for V0 (e.g. ChatGPT → approved spec → Project Workspace → Jarvis).

## 5. Project Workspace layout

```text
<projectWorkspace>/
  config.toml
  features/
    TCG-200/
      metadata.toml
      spec.md
      decisions/           # answered feature-scoped decisions (durable)
  decisions/               # reserved for intentionally promoted project-level knowledge (deferred)
```

### Feature metadata (`metadata.toml`)

Minimum fields:

- `id`
- `title`
- `status` - **product-authority** status only: `draft` | `approved` (later: e.g. `superseded`)
- `specVersion` - workspace-authoritative current approved specification version
- `createdAt`
- `approvedAt`

Jarvis must not rewrite durable product metadata on every pause/resume. Orchestration statuses live in SQLite only.

### Specification authority wording

**The approved feature specification is the sole authoritative definition of product intent for a feature execution.** V0 stores the body as Markdown (`spec.md`); format is an implementation detail, not an architectural coupling.

### Config

**`~/.jarvis/config.toml` (global)**

- `default_project`
- `worktree_root` (default `~/.jarvis/worktrees`)
- optional `projects_root` (default `~/.jarvis/projects`) used only when a project does not override its workspace path

**`<projectWorkspace>/config.toml`**

- `repoPath` (allowlisted absolute path to the target code repository)
- `defaultBranch` / base branch (project-specific; e.g. `dev` for reliq, not assumed `main`)
- `defaultAgent` (e.g. `cursor`) - separate from model
- `defaultModel` (e.g. `grok-4.5-fast`) - separate from agent
- `githubRemote` / `githubRepo` (`owner/name`) for push + PR operations
- Project Workspace path is configurable per project registration; do not hard-code `~/.jarvis/projects/<name>` throughout core

### Project resolution (V0)

Precedence implemented now:

1. Explicit `--project`
2. `default_project`

If neither resolves to a registered project, fail clearly. Keep resolution behind a small abstraction so later `cwd` inference can insert as: explicit > cwd > default. **Do not implement cwd inference in V0.**

- Projects are registered via `jarvis project register` (default workspace `projects_root/<id>`)

## 6. Feature and execution state machines

Two independent machines. Agent/execution completion is never feature completion. Feature → main merge is never a Jarvis transition.

### Feature states (SQLite orchestration)

| State | Meaning |
|-------|---------|
| `ready` | Approved spec available; no active non-terminal execution |
| `running` | Exactly one execution is `running` |
| `needs_decision` | Exactly one execution is `blocked_on_decision` |
| `awaiting_human_review` | Latest execution completed cleanly; feature not complete |
| `complete` | Human marked complete via `jarvis complete`; **does not merge** |
| `failed` | Unrecoverable failure requiring human intervention |
| `interrupted` | Stopped without clean completion, or fail-safe after ambiguous reconcile |

`recovery_required` is **not** a separate feature state in V0. Ambiguous reconcile sets feature/execution to `interrupted` with a structured reason (e.g. `recovery_required`) surfaced by `status`/`show`.

### Execution states

| State | Meaning |
|-------|---------|
| `created` | Record created; not yet running |
| `running` | Adapter process actively running |
| `blocked_on_decision` | Pending or answered-but-not-resumed decision; no live process required |
| `completed` | Adapter exited cleanly with no pending decision |
| `failed` | Adapter/infra failure |
| `interrupted` | SIGINT, crash, clearly dead process, or ambiguous reconcile fail-safe |

**Non-terminal executions (V0):** `created`, `running`, `blocked_on_decision`. At most one per feature.

### Coupling rules

- Feature `running` ⇔ exactly one execution is `running`
- Feature `needs_decision` ⇔ exactly one execution is `blocked_on_decision`
- At most one non-terminal execution per feature in V0
- Duplicate start while a non-terminal execution exists → reject

### Answer vs resume (separate operations)

```text
needs_decision + blocked_on_decision
  → jarvis answer  (persist durable answer; still needs_decision / blocked_on_decision)
  → jarvis resume  (requires an answered decision for that execution; adapter successfully resumes)
  → running + running
```

If answer persists but resume fails to launch, Jarvis must not claim `running`. `resume` must reject if the blocking decision is still `pending`. The REPL may later offer “answer and resume?” as one interaction that still calls two APIs.

### Transitions

Happy path:

```text
ready
  → start → running
  → jarvis ask → needs_decision
  → answer (still needs_decision)
  → resume → running
  → clean execution exit → awaiting_human_review
  → jarvis complete → complete
```

Also allowed in V0:

- `awaiting_human_review` → `start` → `running` (new execution; feature not yet `complete`)
- `failed` or `interrupted` → `start` → `running` when the prior execution is already terminal (creates a new execution; never silently rewrites history)
- `start` loads approved workspace metadata/spec and upserts the operational feature row when missing; it does not author the specification or clobber an existing feature status

`complete` is only valid from `awaiting_human_review` (reject otherwise). Do not auto-transition `failed`/`interrupted` to `ready` during reconcile; leave them until the human starts again or inspects status.

### Spec version pinning

- Workspace `metadata.toml` owns the **current approved** `specVersion`
- SQLite may cache the observed workspace version; cache is never authoritative
- Each execution pins immutable `execution.spec_version` at start
- If workspace `specVersion` ≠ pinned execution version at resume → **reject**; start a new execution. No override in V0.

## 7. CLI / REPL and core APIs

### Layering

```text
REPL  ──┐
Commands ──┼→ Core orchestration APIs → Orchestrator → ports (injected at composition root)
jarvis ask ┘
```

Composition root (`apps/cli`) injects persistence, AgentAdapter, GitPort, GitHubPort, and Project Workspace access implementations. Core never imports those concrete packages.

### Core API surface (conceptual)

**Inspection:** `listProjects`, `getProject`, `listFeatures`, `getFeature`, `loadApprovedSpecification`, `getStatus`, `getFeatureDetail`, `listEvents`

**Lifecycle:** `startFeatureExecution`, `answerDecision`, `resumeFeatureExecution`, `completeFeature`

**Callback:** `requestDecision` (validates trusted execution context)

Future Product Brain may call something like `submitApprovedSpecification`; that API need not be fully designed now. Preserve only the boundary: orchestration consumes an approved spec independently of production method.

### Operational commands

```text
jarvis                              # orchestration REPL
jarvis start <featureId>
jarvis status [--project]
jarvis show <featureId>
jarvis answer <featureId> [--decision <id>] <answer...>
jarvis resume <featureId>
jarvis complete <featureId>
jarvis history <featureId>
jarvis ask ...                      # agent-facing callback
```

### Normalized events → CLI renderer

Adapters emit normalized events; CLI renderer decides presentation:

- `execution_started` (progress signal only; session identity comes from `AgentRun.sessionRef`)
- `progress`
- `tool_activity`
- `execution_completed`
- `execution_failed`
- `execution_interrupted`

`decision_requested` is **not** part of the V0 adapter event contract. The authoritative decision path is `jarvis ask` → `requestDecision` in core (persist pending decision + append runtime event). Adapters must not produce user-facing terminal UX. Cursor output → CursorAdapter → Jarvis events → CLI renderer.

## 8. Persistence / data model

### SQLite tables (current state)

**projects** - registered projects, workspace path, repo path, default agent/model, …

**features** - operational row: id, project_id, orchestration `status`, cached/observed spec version, branch_name, worktree_path, github_pr_number/url, timestamps; optionally cache last known `base_branch` / `base_sha` for display

**executions** - id, project_id, feature_id, pinned `spec_version`, status, agent, model, opaque `adapter_session_ref`, `adapter_kind`, worktree_path, **`base_branch`**, **`base_sha`** (exact commit the feature branch was created from or last verified against at start - for audit/debugging), callback token hash/fields, started_at, ended_at, exit_summary, plus minimal ephemeral runner identity while `running` (e.g. child PID, process-start fingerprint/identity to reduce PID-reuse mistakes, last-known runner timestamp). Exact fields are an implementation detail and must stay minimal.

**decisions** - id, project_id, feature_id, execution_id, spec_version, status (`pending`|`answered`), type, question, why, options_json, recommendation, repo_context, answer, answered_at, workspace_path (durable file), scope (`feature` in V0; `project` reserved)

**events** - append-only audit (`type`, `payload_json`, timestamps, optional execution_id). Not used to reconstruct current state.

### Decision durability

| Kind | Where |
|------|--------|
| Pending | SQLite only |
| Answered, feature-scoped | SQLite + `features/<id>/decisions/<file>` |
| Project-level promoted | Workspace root `decisions/` - **deferred**; no auto-promotion |

### `jarvis answer` durability ordering

1. Validate pending decision  
2. Write durable decision file (temp + rename or equivalent)  
3. Update SQLite decision → answered  
4. Append runtime event  
5. Return success  

If durable file write fails → do not mark answered. If SQLite fails after durable file succeeds → recovery/reconciliation from durable file is possible. Externally visible success requires durable write.

### Callback binding

Prefer lightweight fields on the active execution (token/nonce hash; validity tied to execution `running`). Separate `callback_contexts` table only if implementation proves necessary (document why first).

Token invalid when execution leaves `running`.

## 9. AgentAdapter contract (Cursor V0)

### Interface

```ts
type AgentRun = {
  sessionRef: string; // opaque to core; persisted before/at return
  events: AsyncIterable<AgentEvent>;
};

type CallbackContext = {
  projectId: string;
  featureId: string;
  executionId: string;
  token: string;
};

interface AgentAdapter {
  readonly kind: string;
  start(input: StartExecutionInput): Promise<AgentRun>;
  resume(input: ResumeExecutionInput): Promise<AgentRun>;
}
```

- Session establishment is explicit via `AgentRun.sessionRef`, not inferred from event ordering.
- Core passes structured `callbackContext`; Cursor adapter maps to env (`JARVIS_*`, `PATH`/`JARVIS_BIN`).
- Core never knows Cursor flags, chat IDs, or stream formats.
- Do **not** add empty Claude/Codex stub classes in V0; interface + Cursor implementation is enough.

### Cursor adapter responsibilities

- `create-chat` / `--resume` / `--print` / `--workspace` / `--model` translation
- Parse provider output into normalized `AgentEvent`s
- Return/reuse opaque `sessionRef` (same session on resume unless provider forces otherwise)
- Provider credentials remain outside Jarvis persistence (Cursor login / env)

### `jarvis ask`

Agent invokes without supplying feature/execution identity:

```text
jarvis ask --type product --question "..." --why "..." [--option ...] [--recommendation ...] [--context ...]
```

Core resolves identity from runner-injected trusted context. Reject if:

- execution missing
- execution not `running`
- context mismatch (project/feature/execution/token)
- unresolved pending decision already exists

**Stop contract:** Prompt instructs agent to stop immediately after successful ask and not decide itself. Orchestrator: if pending decision exists when process exits, treat as expected block (`blocked_on_decision`), not failure. V0 does not require killing the process mid-flight on ask.

### Resume

Uses same `sessionRef`, pinned spec content/version, and authoritative answered decision. Stale spec version → reject (new execution required).

## 10. Git / worktree / GitHub

### Isolation rule (hard)

Each feature has its own dedicated branch and Jarvis-managed worktree. Multiple agents/features must **never** share:

- branch
- worktree path
- current working directory
- uncommitted filesystem changes

Layout:

```text
origin/<baseBranch>          # e.g. origin/dev for reliq
        ↓ fetch + safe update
local <baseBranch>
        ↓ create from exact base SHA
feature/<FEATURE-ID>-<slug>
        ↓
~/.jarvis/worktrees/<project>/<FEATURE-ID>/
        ← coding agent --workspace ONLY here
```

A second feature uses a different branch and a different worktree under the same project. Agents must not create their own worktrees or switch branches independently.

**V0 terminology:** One feature has one dedicated feature worktree for its lead/execution agent. That does **not** mean all future agents for a feature share that worktree. Later, when feature leads spawn child tickets/sub-agents, those children should get their **own** child branch + worktree based off the feature branch, then merge back into the feature branch via child PRs. Child-worktree behavior is deferred; V0 must not hard-wire language or APIs that assume “feature = single shared worktree forever.”

### Ports

**GitPort** (conceptual; names may refine in code):

- `refreshBaseBranch` - fetch remote; safely update local configured base branch; return resolved `baseSha`
- `ensureFeatureBranch` - create from the resolved base SHA if missing; if exists, validate ownership for this feature/repo (fail clearly on conflict; do not reset tip to discard work)
- `ensureWorktree` - dedicated path under `worktree_root/<project>/<FEATURE-ID>/`
- push/upstream helpers as needed

Never hard-reset or discard human work on the base branch automatically. Never force-push. No delete-branch API in V0. Never force-push to the configured base branch or to `main`.

**GitHubPort:** `ensureDraftFeaturePr` returning `created` | `exists` | `skipped` (unauthenticated/unavailable). **No merge-to-main method.** “Jarvis cannot merge feature → main” means no supported application capability or API path in V0 (OS/GitHub credentials may still exist outside Jarvis). Feature PRs target the project’s configured base branch (e.g. `dev`), not a hard-coded `main`.

**LinearPort:** reserved stub; unused by V0 lifecycle. Linear is never product-intent authority.

### Safe base refresh

Before any feature branch creation for a new start:

1. Verify the configured base branch exists (local and/or remote tracking).  
2. `git fetch` the configured remote.  
3. Inspect local base branch state.  
4. Fast-forward local base to `origin/<baseBranch>` when that is a clean fast-forward.  
5. **Fail clearly** (do not auto-fix) if:
   - local base has uncommitted changes
   - local base has diverged / local-only commits that make fast-forward ambiguous
   - fetch/auth/remote access fails in a way that prevents knowing current remote tip
6. Never `git pull` blindly on a dirty tree. Never hard-reset base to discard work. Never force-push.

Persist the resolved **base SHA** (and base branch name) on the execution record when starting, for audit/debugging.

### Lifecycle on start (sequencing is mandatory)

**No coding agent may begin planning or implementation until steps 1–6 succeed.**

1. Resolve allowlisted `repoPath` + configured **base branch** (project-specific; reliq uses `dev`)  
2. Load approved specification + metadata (`specVersion`)  
3. `refreshBaseBranch` → resolved `baseSha`  
4. Derive stable branch `feature/<FEATURE-ID>-<slug>`  
5. `ensureFeatureBranch` from that exact `baseSha` (create if missing; ownership-validate if present; do not reset an existing feature branch’s tip)  
6. `ensureWorktree` under configurable `worktree_root/<project>/<FEATURE-ID>/` only  
7. Persist `base_branch` + `base_sha` on the execution (and feature metadata as useful)  
8. Ensure feature branch pushed to configured remote (**no force-push**). If push fails → continue local loop; GitHub soft-fails with clear reason  
9. `ensureDraftFeaturePr` only after upstream exists (or soft-fail if push/auth failed); PR base = configured base branch  
10. Launch adapter with `--workspace` = that feature worktree only  

Jarvis owns this entire git/worktree lifecycle. Cursor receives `--workspace` only (do **not** use Cursor `--worktree` for V0 ownership). Agents must not create alternate worktrees or switch the shared repo checkout.

New executions for the **same** feature reuse that feature’s branch/worktree/PR (still after a successful base refresh attempt when starting a new execution - see below). Feature branches are never auto-deleted in V0.

When starting a **new** execution on an existing feature branch: still refresh base for audit context and record the current remote base SHA on the new execution, but do **not** rebase/reset the existing feature branch onto base automatically in V0 (that would rewrite agent work). Document that integrating latest base into an existing feature branch is a later concern.

Draft PR body documents human-merge-only. Branch protection on the integration branch (e.g. `dev` / `main`) is external defense-in-depth, not V0 automation.

## 11. Crash / restart recovery

Lightweight reconcile at CLI/REPL startup and before mutating commands (no daemon).

**Process identity prerequisite:** Jarvis must not claim it can safely determine that a previously `running` execution is still alive or clearly dead unless it persisted enough runtime identity for that determination. While an execution is `running`, persist minimal ephemeral runner metadata on the execution record (implementation-chosen, e.g. child PID, process-start fingerprint/identity against PID reuse, last-known runner timestamp). If that identity is missing, incomplete, or the liveness check is ambiguous → fail safe: `interrupted` with reason `recovery_required`. Do not add a daemon or process supervisor.

| Situation | Behavior |
|-----------|----------|
| Sufficient identity + clearly dead/missing foreground process while status was `running` | Mark execution `interrupted`; feature `interrupted` |
| Pending decision already persisted | Preserve `blocked_on_decision` / `needs_decision` |
| Insufficient identity, PID reuse doubt, or otherwise ambiguous liveness | Fail safe: mark `interrupted` with reason `recovery_required`; do not pretend `running` or `completed` |
| Answered but not resumed | Remain blocked until successful resume |
| Resume launch fails | Remain blocked; surface error |
| Spec bumped while blocked | Resume rejected; new execution required |
| SQLite deleted | Product authority survives; do not reconstruct Cursor sessions in V0 |
| Duplicate active execution | Reject |

Keep V0 reconciliation simple and deterministic.

## 12. Security / trust (V0)

| Concern | Control |
|---------|---------|
| Repositories | Only registered allowlisted `repoPath` |
| Worktrees | Only under configurable `worktree_root`; one worktree path per feature; agents never share CWD/branch |
| Base branch | Safe fetch + fast-forward only; fail on dirty/diverged base; never hard-reset or force-push |
| Callback | Token bound to `running` execution |
| Secrets | Provider/OS auth; not in specs or git |
| Destructive git | Not exposed |
| Feature merge | No Jarvis API/command/port |
| Agent shell | Agents may run commands inside the worktree; document this trust boundary |
| Audit | Events + durable feature decisions |

## 13. Test strategy

| Layer | Focus |
|-------|-------|
| Unit core | State transitions; answer≠resume; stale specVersion; ask auth; project resolution |
| Unit persistence | Migrations; answer durability ordering; one non-terminal execution invariant |
| Adapter | Fake child process / fixtures → `AgentRun` + events (no live Cursor in CI) |
| Git/GitHub | Temp git repos; mocked GitHubPort; base refresh fast-forward + dirty/diverged fail cases; dedicated worktree isolation |
| CLI | Parse → API; renderer mapping |
| **Integration (required for V0 done)** | Fake `AgentAdapter` full lifecycle (below) |

### Required V0 completion integration test (fake adapter)

Without Cursor or GitHub credentials, prove:

1. Approved spec loaded  
2. Start  
3. Feature branch + dedicated worktree created from refreshed base SHA; agent workspace is only that worktree  
4. Fake agent run (only after base refresh → branch → worktree succeeded)  
5. `jarvis ask` → blocked decision  
6. Durable answer  
7. Resume same execution/session  
8. Clean execution completion → `awaiting_human_review`  
9. `jarvis complete` → `complete`  
10. Assert **no Jarvis code path** can merge feature → main (no merge API/command; port surface check / static or unit guard)

Real Cursor smoke test: optional/manual only. CI must not depend on provider auth.

GitHub soft-fail path should also be covered (skipped PR when unauthenticated).

## Known limitations (V0)

### requestDecision multi-step writes

`requestDecision` performs multiple SQLite writes (decision create → feature status → execution status → event append) without a single transactional boundary.

**Failure window:** a crash mid-sequence can leave a pending decision while feature/execution statuses lag, or statuses updated without an event row.

**V0 mitigation:** Jarvis runs as a foreground single-command CLI (low concurrency). Reconcile/status/show remain the recovery surfaces. A later persistence transaction helper may close this window without changing the decision API.

## 14. Explicitly deferred

- Product Brain / interactive feature authoring  
- Control Room UI / TUI  
- Second coding-agent adapter (no empty stubs)  
- Background/detached runner (keep runner replaceable without changing state machines)  
- cwd project inference  
- Child tickets/branches/PRs; child worktrees based off the feature branch; merge into feature branch  
  (V0: one feature worktree for the lead execution only - not a permanent “all agents share one worktree” model)  
- Autonomous review/CI merge gates  
- Linear sync/decomposition  
- Project Workspace as its own versioned git repo  
- Project-level decision promotion UX  
- Resume override / mid-flight spec migration  
- Branch protection automation via GitHub API  
- Worktree cleanup on complete  
- Reconstructing executions after SQLite wipe  
- Distributed/cloud workers, queues, Kubernetes  
- MCP/socket/daemon callback transports  

## 15. Implementation / setup boundaries (not design gaps)

- Jarvis should become a GitHub repository under the personal account (not tcgreliq org)
- Environment at design time: empty directory, not yet a git repo; `gh` auth was invalid
- Implementation may init git, create personal remote, push **only when** `gh` auth works and repository name is confirmed
- If auth or naming is missing, stop at that boundary rather than guessing
- Do not commit secrets or machine-specific runtime state into the Jarvis repository

## 16. V0 success checklist

V0 is complete when:

1. Approved feature specification loads from Project Workspace (origin-agnostic API)  
2. Configured base branch safely refreshed (fetch + fast-forward or clear failure); feature branch created/identified from that base SHA; dedicated worktree under configurable root; agent workspace isolated to that worktree only  
3. Branch push + draft feature PR when GitHub available (PR targets configured base branch); soft-fail otherwise  
4. One AgentAdapter (Cursor) launched and managed only through Jarvis  
5. `jarvis ask` creates pending decision; feature/execution block correctly  
6. `answer` then `resume` are separate; same session; pinned specVersion enforced  
7. Execution history retained under feature id; `complete` is human-controlled  
8. Feature PR remains open; **no Jarvis merge-to-main capability**  
9. Required fake-adapter integration test passes (section 13)  
10. Runtime disposable / Project Workspace durable principle holds under “delete SQLite” reasoning  

## 17. Recommended approach summary

**Small TypeScript/Node workspace** with `apps/cli` as composition root + `packages/{core,adapters-cursor,persistence}`, core depending only on ports, SQLite relational current state + append-only events, foreground replaceable runner, Cursor Agent CLI as sole adapter, Project Workspace as durable product authority, Jarvis CLI/REPL as primary UX.
