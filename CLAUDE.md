# htcode

Desktop app that rebuilds the core of Claude Code (a coding agent), built solo to learn. The author learns while Claude Code writes the code, so understanding the core matters more than just making it run. Full design: `docs/superpowers/specs/2026-12-03-htcode-design.md`.

## Current architecture

pnpm monorepo, TypeScript, ESM (NodeNext, imports end in `.js`).

- `packages/providers`: model adapters (Anthropic Messages API).
- `packages/protocol`: JSONL wire types (thread/turn/item) and codec, no dependencies.
- `packages/core`: agent core (loop, tools, permissions...), CLI `src/cli/main.ts`, JSONL stdio server `src/server/main.ts`.
- `docs/learn/`: learning notebook (Vietnamese). `.claude/`: hooks, `reviewer` agent, skills `teach-concept` and `merge-module`.

## Current milestone: M3 (streaming, JSONL protocol: thread/turn/item, approval request)

Plans: `docs/superpowers/plans/`. Do nothing outside the current milestone.

## Commands

- `pnpm test`: run all tests (vitest).
- `pnpm typecheck`: tsc per package.
- `pnpm htcode "<prompt>"`: run the agent from the CLI.
- `pnpm --silent htcode:server`: run the agent as a JSONL server on stdin/stdout. `--silent` is needed: without it pnpm prints its own banner on stdout, which breaks "only protocol lines on stdout".
- `node examples/drive-agent.mjs --cwd <dir> [--yes] [--interrupt-after <ms>] "<prompt>" ...`: drive the server from outside over JSONL, no UI (uses the real API; tests run it against `packages/core/test/server/fake-server.ts` via `HTCODE_SERVER`).

## Rules

- **Language**: everything in English (code, comments, docs, specs, plans, harness) except `docs/learn/` (Vietnamese) and the historical M1 plan `docs/superpowers/plans/2026-12-03-m1-agent-loop.md` (left as is).
- **Learning notebook**: when code touches an AI/agent concept not yet in `docs/learn/INDEX.md`, use the `teach-concept` skill to write the concept file BEFORE writing that code. Write and update every note in that skill's writing style (model: `docs/learn/streaming.md`). Not for UI or boilerplate. After each concept, ask the author 2-3 self-check questions.
- **No built-in loops**: no Anthropic SDK Tool Runner, no `maxSteps`/`stopWhen` from any SDK. Write the loop yourself.
- **Milestone scope**: no features beyond the current milestone. Non-goals are in spec section 2 (auto-mode, home-made sandbox, cloud/mobile, marketplace, ToolSearch, LSP, computer use, embeddings, whole-repo snapshots, more than 3 hook types, auto/dontAsk permission modes, multi-provider before the core is done).
- **3-attempt limit**: at most 3 test-fix loops. If the 3rd still hits the same problem, stop, question the approach, write down what was tried and find another way.
- **Commits**: Claude commits itself, Conventional Commits, optional body with lines starting with `- `. NO `Co-Authored-By` line.
- **Git flow**: one branch per module (`feat/`, `chore/`, `test/`, `fix/`), stacked on the previous one if it is not merged yet. Merge only when the author asks, always with the `merge-module` skill (real PR, all commits kept, ` (#N)` on the last commit, original timestamps kept). Never push unless asked; the repo is public.
- **No em dash / en dash** in any file, only the plain hyphen `-`.
- **New structure**: propose the structure to the author before creating a new package or folder.
- Run the `reviewer` agent before each commit or at the end of each big step.

## Hooks (enforced, in `.claude/hooks/`)

Block co-author lines, built-in loops, secrets/.env and `gh pr merge`; flag em dash in `.md`; prettier + tsc for `.ts`; remind about the notebook on `Stop`. Exit 2 blocks, reason on stderr.
