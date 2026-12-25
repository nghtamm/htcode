# htcode - Design

|          |                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Date     | 2026-12-03                                                                                           |
| Status   | Approved (2026-12-03)                                                                                |
| Authors  | CeleX (decisions), Claude (drafting)                                                                 |
| Base doc | `RabilooDev/repo/reports/Tính năng coding agent 2026.md` (research report on 18 coding agents, 2026) |

## 1. Intent and rationale

htcode is a **desktop app that rebuilds the core of Claude Code** (a coding agent with a GUI, similar to the Code tab of Claude Desktop or the Codex app), built solo, **for learning**.

Rationale: the author is fluent on the _configuration_ side of coding agents (harness: CLAUDE.md, rules, agents, skills, hooks, quality control) via the `base` and `postef_system` codebases, but has never _built_ an agent runtime. Every constraint in those harnesses currently relies on the model voluntarily complying, and is not measured. htcode is for understanding from the inside: function calling, the agent loop, tools, hooks, MCP, permissions, caching, context management, and finally multi-provider support.

htcode does **not** aim to replace Claude Code for daily work. The self-written agent is expected to be worse than Claude Code. That is acceptable.

## 2. Goals, non-goals, anti-goals

**Goals**

- Write the agent core yourself (loop, tools, permissions, hooks, cache, context compaction, subagents, MCP client) on Anthropic's Messages API.
- A desktop app that can complete a real coding task end to end without opening a terminal.
- A learning notebook: every new AI concept has an accompanying doc, linked to the corresponding lines of code.
- Architecture open to multiple providers: multiple models (Claude, then GPT, Gemini, local models) running on the self-written agent, and in the final phase, plugging in existing agents (Claude Code, Codex) via adapters.

**Non-goals (not done in the learning version; reopen after M7 only by explicit decision)**

- Auto-mode classifier.
- Writing an OS sandbox yourself (using the existing `sandbox-runtime` is allowed, see 4.7).
- Cloud sessions, remote control, mobile.
- Plugin marketplace.
- ToolSearch (deferred tool loading).
- LSP.
- Computer use, iOS simulator.
- Embeddings / vector index for the codebase. Use grep + file reads.
- Whole-repo snapshot per message. Only snapshot files touched by Edit/Write.
- All ~35 hook types. Only `PreToolUse`, `PostToolUse`, `Stop`.
- Permission modes `auto` and `dontAsk`.
- Multiple model providers before the core is done with Claude.

**Anti-goals (failure even if it runs)**

- Claude Code writes everything and the author does not understand the core. Measured by: the `docs/learn/` notebook is missing concepts, or the author cannot answer the self-check questions.
- Using an SDK's built-in loop (Anthropic Tool Runner, Vercel AI SDK `maxSteps`/`stopWhen`) instead of writing it yourself.
- Burning all credit due to no cache or cost cap.
- The bugs users hate most in commercial agents: opaque cost, silent model switching, file writes that are not reviewed and cannot be undone, context compaction without saying what was dropped, background processes running forever, secrets leaking via child-process argv/env.

## 3. Constraints

- **Solo**, part time (about 10 hours/week). Total estimate: 3 to 5 months through M7 (rough estimate).
- **Way of working**: Claude Code writes code, the author reviews it. Every new AI concept must have a learning doc (section 6).
- **Budget**: the app is tested with the 100 USD/month API credit from the Claude Max plan (does not roll over, expires at period end). Claude Code used for development is billed to the Max plan, separately. The credit cannot be used for Claude Code.
- **Cross-platform**: targets macOS, Windows, Linux. M1-M7 meet the "done" criteria on macOS (plus Linux if convenient). Code stays clean regarding paths, line endings and processes so it can run on Windows, but Windows is tested thoroughly after M7. On Windows, the `bash` tool runs via **Git Bash** (same bash syntax, only one command splitter needed), with no sandbox, only per-command approval.
- **Public repo** on GitHub (`nghtamm/htcode`). Location: `~/Documents/dev/htcode`.
- Do not use the word "Claude" in the product name (Anthropic trademark).

## 4. Options considered and decisions

### 4.1 Overall approach

| Approach                      | Description                                                                                  | Assessment                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A. Write own agent (chosen)   | Self-written agent core, calls models via API                                                | Learn almost all of the AI part                                           |
| B. Wrap an existing agent     | UI drives Claude Code/Codex via Agent SDK, app-server, ACP (T3 Code style)                   | Good product fast, but the AI part is a black box. Learn about one third  |
| A + plug point for B (chosen) | Do A, design an `AgentAdapter` interface up front so existing agents can be plugged in later | Fits the learning goal, keeps the path to the final "multi-provider" goal |

Rationale: the goal is learning, so choose A. Most current desktop products go B because they build products to sell, while open-source agents (pi, OpenCode, Cline, Crush, Goose) go A and are the best learning material. Zed and OpenHands do both.

### 4.2 Core language: **TypeScript**

Considered Go, Rust, Python, Dart. TypeScript: one language for both core and UI, the best official Anthropic and MCP SDKs, the most sample code (pi, OpenCode, Gemini CLI), close to JS/Dart which the author already knows. Rust is ruled out for this phase (no official Anthropic SDK, learning both in parallel slows both). To learn Rust, rewrite part of the core after M7 as a separate exercise.

### 4.3 Desktop UI: **Electron + React**

Considered Flutter desktop, Tauri + React, Tauri + Dioxus/Leptos, native Rust GUI. Electron + React: same TS as the core, has xterm.js and diff/editor libraries, the path taken by OpenCode, Goose, OpenHands, T3 Code. Tauri is ruled out because the UI would still be React, and OpenCode dropped Tauri because of the webview and sidecar.

### 4.4 Model call layer: **Anthropic SDK (`@anthropic-ai/sdk`) + self-written `ModelProvider` interface**

Considered Vercel AI SDK. The Anthropic SDK exposes the exact structure of Claude's API, gives direct cache control, and gets new features first. Vercel AI SDK can be plugged in later as one `ModelProvider` implementation in the multi-provider phase, using only the model-call part.

### 4.5 API calls in M1: **plain `fetch`, switch to the SDK in M2**

The API call function (about 30-50 lines) is self-written in M1 to see the real JSON. The M1 loop and tools stay unchanged in M2.

### 4.6 Runtime and repo

- **Node + pnpm**. Electron runs Node, so the core shares the runtime.
- **Monorepo** with pnpm workspaces (section 5.1).
- **Sessions stored as JSONL files**, one file per session, append-only.
  - _Claude's decision:_ sessions are **resumable** after closing the app, so the file stores the full message history sent to the API (exact `messages` shape), not only display events.
  - The same session file serves as a fixture at **2 layers**: model responses (so `ReplayProvider` can replay the loop without calling the API) and Thread/Turn/Item JSONL events (to replay the UI). This format must be finalized in M3/M4.

### 4.7 Sandbox

Use Anthropic's open-source `sandbox-runtime` (not self-written) to isolate bash commands on macOS and Linux. Support must be verified before starting (see section 10). On Windows there is no sandbox, only per-command approval.

_Claude's decision:_ the sandbox is **off by default**, the user turns it on. When on, commands still go through permission rules and approval prompts as usual. The sandbox is only an extra protection layer and does not auto-allow commands (unlike Claude Code). The M5 criterion about splitting compound commands therefore keeps its meaning.

### 4.7b Config format: **Claude Code compatible**

htcode reads a **subset** of Claude Code's formats, using Claude Code's official docs as the spec:

- Instruction files: `CLAUDE.md` and `AGENTS.md`.
- Permission rules in `.claude/settings.json` (and `settings.local.json`) with syntax like `Bash(npm test *)`, `Read(...)`, `Edit(...)`, order deny, ask, allow.
- Hooks: receive JSON via stdin, exit code 2 blocks, only 3 events `PreToolUse`, `PostToolUse`, `Stop`.
- MCP: `.mcp.json`.
- Subagents: markdown files with frontmatter (`name`, `description`, `tools`, `model`) in `.claude/agents/`.

Benefit: the existing harnesses in `base`/`postef_system` serve as real test data, and behavior can be compared directly with Claude Code. Unsupported parts of the format are ignored with a one-line warning, not an error.

### 4.8 Model

- **Haiku 5.5** for everything in the early phase to save credit.
- Once the core is stable: add a **model and effort selector** in the app (Haiku/Sonnet/Opus, low to max), showing per-model pricing.

### 4.9 Other decisions

- **Harness**: minimal, for Claude Code only (section 7).
- **Learning notebook**: Vietnamese, keeping English terms and keywords.
- **Testing**: unit tests for the error-prone parts of the core + replay fixtures. Agent quality eval task set deferred until after M7.
- **Commits**: Claude commits and picks the message per Conventional Commits. The message may have a body: a blank line then bullets starting with `- `. Author is CeleX only, **no `Co-Authored-By` line** (enforced by hook, section 7).
- **UI**: use **Tailwind CSS**. Visual style **like Cline**: compact, minimal, editor-like theme (light/dark); session header shows tokens, cost and a context bar; tool steps shown as collapsed, expandable rows; Approve/Reject buttons at the bottom of the chat pane; input box at the very bottom. Style inspiration only, no Cline name, logo or assets.

## 5. Architecture

### 5.1 Monorepo structure

```
htcode/
├── packages/
│   ├── protocol/     # JSONL event definitions shared by core and UI (types + schema)
│   ├── providers/    # interface ModelProvider + AnthropicProvider
│   └── core/         # agent loop, tools, permissions, hooks, context, sessions; headless CLI
├── apps/
│   └── desktop/      # Electron + React, runs the core as a child process
├── examples/         # external scripts that drive the core over JSONL (from M3)
└── docs/
    ├── learn/        # learning notebook (Vietnamese)
    └── superpowers/specs/
```

### 5.1b Directory structure principles

- Structure must follow convention, checked against similar open-source projects before finalizing: pi (`packages/ai`, `agent`, `coding-agent`, `mcp`, `tui`), OpenCode (monorepo `packages/*`), T3 Code (`apps/*` + `packages/contracts`), Crush (`internal/agent`, `permission`, `session`, `hooks`...).
- Each package has clear boundaries, a single export point, no circular imports. The UI depends only on `protocol`, not on `core`.
- Whenever a milestone needs a new directory or package, propose the structure (with reference projects) before creating it. The author reviews the structure continuously during the work.

### 5.2 Core / UI boundary

- The core is a headless process, communicating via **JSONL over stdio** (the Codex App Server model). The Electron UI spawns the core as a child process.
- Data model: a **Thread** (one conversation) has many **Turns** (one user turn + all agent steps until it stops), each Turn has many **Items** (text, tool call, tool result, approval request, diff...). Each item has a lifecycle `started`, delta, `completed`.
- The core runs without the UI: an external script can drive the agent via JSONL. This is the M3 done criterion.

### 5.3 Two extension interfaces

- `ModelProvider`: `stream(messages, tools, options)` returns a common event stream (`message_start` with usage, `text_delta`, then one complete `message` that holds the tool calls, usage and stop reason, since no tool may run before the message is complete) + `capabilities` (cache support, suitable file-edit tool type, token pricing). Early phase has only `AnthropicProvider`, without `capabilities`: that field is added with the second provider, after M7 (decided 2026-12-21).
- `AgentAdapter`: start session, send turn, stream events, answer approval, interrupt, capabilities. Early phase has only the adapter for the self-written agent. Final phase adds adapters for Claude Code (Agent SDK), Codex (app-server), other agents (ACP). Idea borrowed from T3 Code.

### 5.4 Tools

- `read_file` (offset/limit, line numbers), `edit_file` (exact string replace, must match uniquely, file must have been read first), `write_file`, `list_files`/glob, `grep`, `bash` (default timeout 2 minutes, max 10 minutes; output longer than about 30,000 characters is written to a file, returning a preview + path).
- Read-only tools run in parallel, write tools run sequentially. Every `tool_use` must have a `tool_result`, even on error or denial (`is_error`).

### 5.5 Permissions

- Modes: manual (ask per step), acceptEdits, plan, bypass.
- _Claude's decision:_ **plan mode** = only read tools allowed (`read_file`, `list_files`, `grep`, and `bash` only when it matches a read-only allow rule). The agent writes the plan as text, the plan is saved to the session and is itself the "plan" re-injected after context compaction (5.6). The user leaves plan mode by switching modes. No plan/todo tool is added, since tool definitions must be fixed from session start to preserve the cache.
- allow/ask/deny rules, deny evaluated first. Compound commands (`&&`, `|`, `;`) are split, every part must be allowed.
- Always blocked: `rm` targeting the root, home or cwd directory; writes to `.git` and shell rc files.

### 5.6 Context and cost

- Stable cached prefix: tools, then system, then `AGENTS.md`/`CLAUDE.md`, then messages. Dynamic data at the end. Never change tool definitions mid-session.
- Cost meter per turn and per session total, model name on each turn, USD cap per session.
- Context compaction: first clear old tool results; if still over the threshold, summarize and re-read up to 5 recently touched files, re-inject instruction files and the plan. The UI shows what was compacted.

## 6. Learn-while-building process

- Claude Code writes code. When code touches an **AI/agent concept** not yet in `docs/learn/INDEX.md`, Claude Code must create the concept file **before** writing that code.
- Does not apply to UI and boilerplate (Electron, Vite, CSS config...).
- Template for each `docs/learn/<concept>.md` file:
  - Keyword để tìm (search keywords, English)
  - Giải thích ngắn (explanation in Vietnamese: numbered parts, one idea each, built around one concrete example, ending with a short recap)
  - Trong code của mình (in my code: path + line)
  - Tài liệu gốc (original docs, official first)
  - Câu hỏi tự kiểm tra (2-3 self-check questions)
  - Ngày học / mốc (date learned / milestone)
- After each concept, Claude Code asks the author 2-3 short questions before moving on.
- `INDEX.md` lists concepts in the order learned, with milestone.
- One note must be enough to understand the concept and answer its questions. The writing style is defined in the `teach-concept` skill; for more depth, follow the source link.

## 7. htcode repo harness

Minimal, for Claude Code only:

- Short `CLAUDE.md`: goals, architecture, current milestone, common commands.
- Rules:
  - Learning notebook (section 6).
  - Do not use the Anthropic SDK Tool Runner or any SDK's built-in loop.
  - Do not add features beyond the current milestone; non-goals list (section 2).
  - **3-attempt limit**: when implementing and testing a feature, or fixing a bug and retesting, loop test-fix at most 3 times. If the 3rd attempt still hits the same issue, stop, question the current approach, record the approaches tried and find another approach instead of continuing the same way.
  - Commits: Claude commits and picks a Conventional Commits message (optionally with a `- ...` body), no `Co-Authored-By` line.
  - No em dash / en dash in any file.
  - Language: English everywhere except `docs/learn/` (Vietnamese) and the historical M1 plan.
  - Git flow: one branch per module; merge only via the `merge-module` skill (real PR, all commits kept, ` (#N)` on the last commit, original timestamps kept).
- `reviewer` agent (read-only, runs before each commit or at the end of each step): reads `git diff`, checks two things:
  - **Rule compliance** (things hooks cannot catch because they need semantic understanding): does it go beyond the current milestone or touch the non-goals list; does each new AI concept have a file in `docs/learn/` with the right template and writing style; does the core have unit tests for error-prone parts; does the loop keep the invariant "every `tool_use` has a `tool_result`".
  - **Code quality**: logic bugs, error handling, naming, package boundaries (UI does not import `core` directly, only via `protocol`).
  - Returns a list of issues by severity, does not fix them.
- `teach-concept` skill: defines the concept file template and the writing style from section 6.
- `merge-module` skill: the merge procedure (section 7 git flow).
- **Hooks** (hard enforcement, not dependent on model compliance):

  | Hook                    | Event                                                  | Action                                                                                                                                                                          |
  | ----------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Block co-author         | `PreToolUse` for `Bash`                                | If the command is `git commit` and contains `Co-Authored-By`, block (exit 2) with a reason                                                                                      |
  | Block built-in loop     | `PreToolUse` for `Edit`/`Write` in `packages/`         | If new content contains `toolRunner`, `tool_runner`, `maxSteps`, `stopWhen`, block                                                                                              |
  | Block secrets           | `PreToolUse` for `Edit`/`Write`/`Bash`                 | Block writing or `git add` of `.env` files; block content resembling an API key (`sk-ant-...`)                                                                                  |
  | Block `gh pr merge`     | `PreToolUse` for `Bash`                                | Block; merges go through the `merge-module` skill                                                                                                                               |
  | Block em dash           | `PostToolUse` for `Edit`/`Write` on `.md` files        | If `—` or `–` is present, report back for fixing                                                                                                                                |
  | Format + type check     | `PostToolUse` for `Edit`/`Write` on `.ts`/`.tsx` files | Run the formatter and `tsc --noEmit` for the affected package, feed errors back to Claude                                                                                       |
  | Learning notebook nudge | `Stop`                                                 | If files in `packages/core` or `packages/providers` changed during the turn but `docs/learn/` did not, block stopping (exit 2), prompting a check for new concepts needing docs |

  Kept as rules (cannot become hooks because they need semantic understanding): 3-attempt test-fix limit, milestone scope, non-goals list. The latter two are checked by `reviewer`.

- Extend further only when truly needed.

## 8. Roadmap

The UI starts at M4 and grows alongside the core. Each milestone ends with a real task, not just a checklist tick.

| Milestone | Agent core                                                                                                                                                                                 | Desktop UI                                        | Done criteria                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| M1        | CLI: loop + `read_file`/`list_files`/`edit_file`, API calls via plain `fetch`                                                                                                              | -                                                 | Agent fixes a failing test over a few turns                                                                  |
| M2        | Switch to Anthropic SDK; `bash`, `grep`/glob; edit checks unique match; parallel reads / sequential writes; errors return `is_error`; turn and USD limits; **cost meter + prompt caching** | -                                                 | Every `tool_use` has a `tool_result`; `cache_read_input_tokens` is most of the input from the second turn on |
| M3        | JSONL protocol (thread/turn/item, approval request), streaming                                                                                                                             | -                                                 | An external script drives the agent without the UI                                                           |
| M4        | Record real sessions as replay fixtures                                                                                                                                                    | Minimal UI: streamed chat, tool cards, cost meter | A real session can be replayed in the app from a fixture, at zero token cost                                 |
| M5        | Permission prompts + allow/ask/deny rules, compound command splitting, sensitive path blocking; integrate `sandbox-runtime` where supported                                                | Permission cards, mode selector                   | `safe && rm -rf x` is caught at the second subcommand                                                        |
| M6        | Context compaction                                                                                                                                                                         | Context meter, show what was compacted            | A long session past the threshold continues correctly                                                        |
| M7        | Snapshot of touched files + rewind; MCP client (official SDK); subagents (Agent tool); `PreToolUse`/`PostToolUse`/`Stop` hooks                                                             | Diff pane, session list, rewind button            | Rewind restores files correctly; a stdio MCP server runs; a hook exit 2 blocks a tool                        |

**After M7** (order decided when reached):

- Model + effort selector.
- Second model provider (self-written with the `openai` SDK, or via Vercel AI SDK).
- Existing-agent adapter (Claude Code via Agent SDK as a baseline).
- Agent quality eval task set.
- Per-session worktree, auto-memory, path-scoped rules.

## 9. Testing

- Unit tests for:
  - Loop: every `tool_use` has a `tool_result`, stops correctly when there are no more tool calls, respects turn/USD limits.
  - Permission rules: deny/ask/allow order, compound command splitting, blocked paths.
  - `edit_file`: unique match, no match, multiple matches, file not read yet.
- JSONL fixtures from real sessions to test the UI and loop without calling the API.
- The 3-attempt test-fix limit (section 7) applies to every implement/fix loop.

## 10. Risks and open questions

- **`sandbox-runtime`**: support scope on macOS/Linux and integration approach not yet verified. Windows is settled as no sandbox.
- **Windows via Git Bash**: requires the user to install Git for Windows; Windows and POSIX paths need conversion when passed between tools and Git Bash. Test thoroughly after M7.
- **Claude Code formats may change**: htcode follows the docs as of implementation time, only a subset.
- **Billing for Claude Code via Agent SDK** (for the final-phase adapter): not yet verified whether it bills to the Max plan or API credit, and whether the terms allow it.
- **Haiku 5.5** may be weak at real coding tasks, making it easy to confuse "bad agent" with "bad model". When evaluating the agent, occasionally rerun the same task with Sonnet for comparison.
- **Time estimates** are rough, not based on measurements.

## 11. Planner / implementer discretion

The following are left to the implementer, no need to ask:

- Specific UI libraries beyond Tailwind CSS (state management, components, diff library, Electron bundler), as long as the Cline-like style from 4.9 is kept.
- Detailed JSONL event schema, as long as it follows the Thread/Turn/Item model in 5.2.
- Detailed directory structure inside each package.
- App packaging and signing per OS.
- Test runner (suggested vitest) and TS runner (suggested tsx).

## 12. Author's own tasks (non-code)

- Claim the 100 USD credit: claude.ai, Settings, Billing, API credits section, link the Console organization.
- Create a dedicated htcode workspace in Console, set a spend limit (suggested about 80 USD/month), create an API key in that workspace.
