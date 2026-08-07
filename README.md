# Jarvis V0

Local-first CLI that orchestrates one feature lifecycle: approved Project Workspace spec → branch/worktree → (optional draft PR) → Cursor agent → `jarvis ask` / answer / resume → human `complete`.

**V0 is not** Product Brain, Control Room UI, Linear sync, multi-provider routing, child tickets/PRs, or merge-to-main automation.

Design: [docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md](docs/superpowers/specs/2026-08-07-jarvis-v0-feature-lifecycle-design.md)

## Install

Requires Node.js 22+ and pnpm 9.

```bash
pnpm install
pnpm test
```

Run the CLI via `pnpm --filter @jarvis/cli jarvis …` (or link the `jarvis` bin after install).

## Configure

Global config lives at `~/.jarvis/config.toml` (override home with `JARVIS_HOME`):

```toml
default_project = "reliq"
# worktree_root = "~/.jarvis/worktrees"
# projects_root = "~/.jarvis/projects"
```

Each project workspace under `projects_root/<id>/` needs `config.toml` (repo path, default branch/agent/model) plus `features/<id>/metadata.toml` and `spec.md`. See `fixtures/project-workspace/reliq/` for a sample.

Register the project once before starting features:

```bash
# 1. Put Project Workspace at projects_root/<id>/ (or pass --workspace)
# 2. Register once
jarvis project register reliq
# optional: jarvis project register reliq --set-default

# 3. Start an approved feature (no manual SQLite seeding)
jarvis start TCG-200
```

Runtime state is disposable SQLite at `~/.jarvis/state.sqlite`. Project Workspace holds durable product authority.

## Commands + REPL

Bare `jarvis` opens the orchestration REPL (`status`, `show`, `start`, `answer`, `resume`, `complete`, `history`, `help`, `exit`).

CLI subcommands:

| Command | Purpose |
|---------|---------|
| `jarvis project register <id>` | Register project from `projects_root/<id>` (or `--workspace`) |
| `jarvis start <featureId>` | Start execution |
| `jarvis status` | Project status |
| `jarvis show <featureId>` | Feature detail |
| `jarvis answer <featureId> <text>` | Record a decision (does not resume) |
| `jarvis resume <featureId>` | Resume after answer |
| `jarvis complete <featureId>` | Human marks feature done |
| `jarvis history <featureId>` | Event history |
| `jarvis ask …` | Agent-facing decision request (trusted env callback; not for REPL) |

Pass `--project <id>` when not using `default_project`.

## Notes

- **Human-only merge.** Jarvis never merges a feature branch to the base branch. You merge after review.
- **`gh auth` soft-fail.** Draft PR creation uses the GitHub CLI. If `gh` is missing or unauthenticated, GitHub steps skip with a clear reason; local orchestration continues.
- **`requestDecision` writes** are not one SQLite transaction; a mid-flight crash can leave partial decision state (see design Known limitations).
