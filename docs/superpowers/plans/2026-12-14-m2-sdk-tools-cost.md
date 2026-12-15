# M2: SDK, bash/grep/glob, parallel reads, limits, cost meter, prompt caching - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the M1 agent onto `@anthropic-ai/sdk`, add `bash`, `glob` and `grep` tools, run read-only tools in parallel, add turn/USD limits, a per-turn cost meter and prompt caching, so a real run shows every `tool_use` paired and `cache_read_input_tokens` covering most of the input from turn 2 on.

**Architecture:** `@htcode/providers` is the only package that imports the SDK; it re-exports the SDK types under the M1 names, a `createAnthropicSender` factory, the error class and a price table. `@htcode/core` keeps its hand-written loop (`runAgent`) and gains a `readOnly` flag per tool, batch execution, cost/limit accounting and a dangling-`tool_use` closer. The CLI wires the new tools and prints cost and cache stats.

**Tech Stack:** TypeScript (strict, ESM NodeNext), Node >= 22 (dev machine: 26), pnpm workspaces, vitest, tsx, `@anthropic-ai/sdk` (latest).

**Spec:** `docs/superpowers/specs/2026-12-03-htcode-design.md` (sections 2, 4.4, 4.5, 5.3, 5.4, 5.6, 8 row M2, 9).

**Already done in M1 (no task):** `edit_file` unique-match and read-before-edit checks; tool errors returned as `is_error`; `--max-turns`. The full `ModelProvider` interface with `stream()` (spec 5.3) arrives with streaming in M3; M2 keeps the `createMessage` function seam.

## Global Constraints

- Default model `claude-haiku-5-5`, `max_tokens` 16000, `output_config.effort` default `"low"`. Never send `temperature`, `top_p` or `top_k`.
- `anthropic-version: 2026-10-21` (set explicitly on the SDK client).
- Hand-written loop only: no SDK Tool Runner, no `toolRunner`/`tool_runner`/`maxSteps`/`stopWhen` (the `pre-write` hook blocks them under `packages/`).
- Only `packages/providers` depends on `@anthropic-ai/sdk`. `core` imports SDK types and errors through `@htcode/providers`.
- Assistant content is appended exactly as received (thinking blocks included). Never edit or delete an earlier message: Haiku 5.5 preserved thinking and the prompt cache both break on history edits. Repairs are new appended messages.
- Every `tool_use` gets exactly one `tool_result`, all results of a turn in one user message, in `tool_use` order; failures use `is_error: true`.
- Prices (USD per million tokens, from the Claude API skill, cached 2026-11-03; re-check before trusting a bill): Haiku 5.5 input 0.10, output 0.50, cache write (5 min) 0.125, cache read 0.01, and above 100K prompt tokens input 0.50, output 2.50, cache write 0.625, cache read 0.05; Sonnet 5.5 input 2, output 10, cache write 2.50, cache read 0.10; Opus 5.5 input 4, output 20, cache write 5, cache read 0.20.
- Minimum cacheable prefix on these models: 512 tokens.
- English everywhere except `docs/learn/` (Vietnamese, teach-concept template). No em/en dash. Conventional Commits, no `Co-Authored-By`.
- One branch per task, stacked on the previous task's branch (names in each task). Do not merge or push; the author merges with the `merge-module` skill.
- 3-attempt test-fix limit per issue (CLAUDE.md).

## Review Focus

1. A response that stops on `max_tokens` (or a USD cap hit) after emitting `tool_use` blocks: the history must still be valid to resume, closed by an appended user message of `is_error` results, the assistant message untouched. (Task 3)
2. `bash` running `sleep 100 &` or a command that never exits: the tool must return (at exit or timeout) and kill the whole process group, leaving no background process. (Task 5)
3. `bash` running `echo $ANTHROPIC_API_KEY`: the child must not see any `ANTHROPIC_*` variable. (Task 5)
4. `grep`/`glob` over a tree with a symlink pointing outside the project, a binary file and `node_modules`: results stay inside the project and skip the rest. (Task 6)
5. `--model` with no known price while a USD cap is set: the run must fail fast instead of silently ignoring the cap. (Task 3)

---

### Task 1: Switch the providers package to the Anthropic SDK

Branch: `feat/anthropic-sdk` (from `main`).

**Files:**

- Modify: `packages/providers/package.json` (add `@anthropic-ai/sdk`)
- Modify: `packages/providers/src/anthropic/types.ts` (aliases of SDK types)
- Modify: `packages/providers/src/anthropic/client.ts` (SDK-based sender)
- Modify: `packages/providers/src/index.ts`
- Modify: `packages/core/src/cli/print.ts`, `packages/core/src/cli/main.ts`, `packages/core/src/cli/debug-log.ts` (error class, sender)
- Modify: `packages/core/test/**` where they build responses or import `AnthropicHttpError`
- Test: `packages/providers/test/client.test.ts` (rewrite)
- Modify: `docs/learn/messages-api.md` (section "Trong code của mình": point at the new sender)

**Interfaces:**

- Produces (from `@htcode/providers`):
  - `type MessagesRequest = Anthropic.MessageCreateParamsNonStreaming`
  - `type MessagesResponse = Anthropic.Message`
  - `type MessageParam = Anthropic.MessageParam`
  - `type ToolUseBlock = Anthropic.ToolUseBlock`
  - `type ToolResultBlock = Anthropic.ToolResultBlockParam`
  - `type ToolDefinition = Anthropic.Tool`
  - `type Usage = Anthropic.Usage`
  - `APIError` (re-export of `Anthropic.APIError`)
  - `createAnthropicSender(opts: { apiKey: string; fetch?: typeof fetch; baseURL?: string; maxRetries?: number }): (req: MessagesRequest) => Promise<MessagesResponse>`
- Removed: `createMessage`, `CreateMessageOptions`, `AnthropicHttpError`, the hand-written interfaces (`TextBlock`, `ThinkingBlock`, `AssistantBlock`).

- [ ] **Step 1: Add the dependency**

Run: `pnpm --filter @htcode/providers add @anthropic-ai/sdk`
Expected: `packages/providers/package.json` lists `@anthropic-ai/sdk`; `pnpm-lock.yaml` updated.

- [ ] **Step 2: Write the failing tests** in `packages/providers/test/client.test.ts` (replace the M1 tests). Use a `vi.fn` fetch returning `new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })` and `maxRetries: 0`.

```ts
it("posts to /v1/messages with api key and version 2026-10-21", async () => {
  // fetch returns a valid Message JSON; call sender({ model: "m", max_tokens: 100, messages: [...] })
  // expect url to end with "/v1/messages", header x-api-key === "k",
  // header anthropic-version === "2026-10-21"
});
it("sends the request body unchanged and never adds sampling params", async () => {
  // parsed body has model, max_tokens, messages, output_config; no temperature/top_p/top_k keys
});
it("returns the parsed Message", async () => {
  // result.stop_reason === "end_turn", result.usage.input_tokens === 1
});
it("throws APIError with status and type on a 400", async () => {
  // fetch returns 400 { type: "error", error: { type: "invalid_request_error", message: "bad" } }
  // await expect(sender(req)).rejects.toBeInstanceOf(APIError); error.status === 400
});
```

- [ ] **Step 3: Run to see them fail**

Run: `pnpm vitest run packages/providers`
Expected: FAIL (`createAnthropicSender` is not exported).

- [ ] **Step 4: Implement** `types.ts` as the alias list above and `client.ts` with `createAnthropicSender`: one `new Anthropic({ apiKey, fetch, baseURL, maxRetries, defaultHeaders: { "anthropic-version": "2026-10-21" } })` per call of the factory, returning `(req) => client.messages.create(req)`. Default `maxRetries` stays the SDK default (2). Update `index.ts` exports.

- [ ] **Step 5: Move core to the new API**

`main.ts`: `const send = createAnthropicSender({ apiKey })`. `print.ts` `formatError`: `APIError` -> `API error ${status}: ${message}`. `debug-log.ts`: unchanged behavior (logs request, then response or error message). Fix core tests that construct `MessagesResponse` literals: SDK `Message` needs `type: "message"`, `role: "assistant"`, `stop_sequence: null`, and full `Usage` fields; add one helper `fakeMessage(content, stop_reason, usage?)` in `packages/core/test/agent/helpers.ts` and use it from every loop test.

- [ ] **Step 6: Verify**

Run: `pnpm test && pnpm typecheck`
Expected: all tests PASS, no type errors. `grep -rn "@anthropic-ai/sdk" packages/core` prints nothing.

- [ ] **Step 7: Update the learning note** `docs/learn/messages-api.md`: "Trong code của mình" points to `packages/providers/src/anthropic/client.ts:<line>`, plus one Vietnamese sentence on what the SDK adds over raw fetch (retries, typed errors, types).

- [ ] **Step 8: Commit**

```bash
git add -A packages docs/learn pnpm-lock.yaml
git commit -m "feat(providers): switch messages api calls to the anthropic sdk"
```

---

### Task 2: Cost meter and prompt caching

Branch: `feat/cost-meter` (from `feat/anthropic-sdk`).

**Files:**

- Create: `packages/providers/src/anthropic/pricing.ts`
- Modify: `packages/providers/src/index.ts`
- Modify: `packages/core/src/agent/loop.ts`
- Test: `packages/providers/test/pricing.test.ts`, `packages/core/test/agent/loop.test.ts`
- Create: `docs/learn/prompt-caching.md`, row in `docs/learn/INDEX.md`

**Interfaces:**

- Consumes: `Usage`, `MessagesRequest` from Task 1.
- Produces:
  - `costUsd(model: string, usage: Usage): number | null` (null = unknown model)
  - `hasPricing(model: string): boolean`
  - `AgentEvent` `turn_usage` becomes `{ type: "turn_usage"; turn: number; model: string; usage: Usage; costUsd: number | null; totalCostUsd: number | null }`
  - `AgentResult.totalUsage` becomes `{ input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }` and `AgentResult.totalCostUsd: number | null`

- [ ] **Step 1: Write the concept note first** (teach-concept skill): `docs/learn/prompt-caching.md` (prefix match, order tools -> system -> messages, top-level automatic `cache_control`, 512-token minimum, write 1.25x / read 0.1x, `cache_read_input_tokens` vs `input_tokens`, what silently invalidates it). Add the INDEX row (STT 6, M2, 2026-12-14). Write 2-3 self-check questions.

- [ ] **Step 2: Write the failing pricing tests**

```ts
it("prices haiku 5.5 under 100K prompt tokens", () => {
  expect(
    costUsd("claude-haiku-5-5", u({ input_tokens: 50_000, output_tokens: 1_000_000 })),
  ).toBeCloseTo(0.505);
  expect(costUsd("claude-haiku-5-5", u({ cache_read_input_tokens: 50_000 }))).toBeCloseTo(0.0005);
  expect(costUsd("claude-haiku-5-5", u({ cache_creation_input_tokens: 50_000 }))).toBeCloseTo(
    0.00625,
  );
});
it("uses the long-context haiku rate when the prompt exceeds 100K tokens", () => {
  // input 60_000 + cache_read 50_000 => prompt 110_000 > 100_000:
  expect(
    costUsd("claude-haiku-5-5", u({ input_tokens: 60_000, cache_read_input_tokens: 50_000 })),
  ).toBeCloseTo(0.0325);
});
it("prices sonnet 5.5 and opus 5.5", () => {
  expect(costUsd("claude-sonnet-5-5", u({ input_tokens: 1_000_000 }))).toBeCloseTo(2);
  expect(costUsd("claude-opus-5-5", u({ output_tokens: 1_000_000 }))).toBeCloseTo(20);
});
it("returns null for an unknown model", () => {
  expect(costUsd("test-model", u({ input_tokens: 1 }))).toBeNull();
});
```

(`u(partial)` fills missing token fields with 0 and null cache fields.)

- [ ] **Step 3: Run to see them fail.** `pnpm vitest run packages/providers` -> FAIL (module not found).

- [ ] **Step 4: Implement `pricing.ts`** with a `PRICES` record keyed by model id holding the Global Constraints values. Prompt tokens = `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` (null fields count as 0); only Haiku 5.5 has the over-100K tier. Comment the source and date.

- [ ] **Step 5: Write the failing loop tests**

```ts
it("sends top-level cache_control ephemeral on every request", ...);
// every captured request has cache_control: { type: "ephemeral" }
it("keeps system and tools byte-identical across turns", ...);
// JSON.stringify(requests[0].system) === JSON.stringify(requests[1].system), same for tools
it("emits per-turn cost and running total with the model name", ...);
// model "claude-haiku-5-5", two turns with usage {input 50_000, output 0}:
// events turn_usage[0].costUsd ~ 0.005, turn_usage[1].totalCostUsd ~ 0.01, model === "claude-haiku-5-5"
it("sums cache fields into totalUsage", ...);
// two turns with cache_read 100 and cache_creation 50 each => totals 200 / 100
it("reports null cost for an unknown model", ...);
// model "test-model" => totalCostUsd === null
```

- [ ] **Step 6: Run to see them fail**, then implement in `loop.ts`: add `cache_control: { type: "ephemeral" }` to the request object (if the installed SDK's `MessageCreateParams` has no top-level `cache_control`, upgrade the SDK; do not cast); accumulate the four token fields (null -> 0); compute `costUsd` per turn and a running total (stays null once any turn is null).

- [ ] **Step 7: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 8: Commit**

```bash
git add -A packages docs/learn
git commit -m "feat(core): add per-turn cost meter and automatic prompt caching"
```

---

### Task 3: USD cap and closing dangling tool_use

Branch: `feat/run-limits` (from `feat/cost-meter`).

**Files:**

- Create: `packages/core/src/agent/tool-pairing.ts`
- Modify: `packages/core/src/agent/loop.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/agent/tool-pairing.test.ts`, `packages/core/test/agent/loop.test.ts`
- Modify: `docs/learn/agent-loop.md` (add a short Vietnamese section on limits and closing dangling `tool_use`)

**Interfaces:**

- Consumes: `costUsd`, `hasPricing` (Task 2).
- Produces:
  - `findUnpairedToolUses(messages: MessageParam[]): string[]` (ids of `tool_use` blocks with no `tool_result` anywhere after them)
  - `closeDanglingToolUses(messages: MessageParam[], reason: string): void` (if the last message is an assistant message with `tool_use` blocks, appends ONE user message with an `is_error: true` result per block, content `Not executed: ${reason}`; otherwise no-op)
  - `RunAgentOptions.maxCostUsd?: number`
  - `StopReason` gains `"max_cost"`

- [ ] **Step 1: Write the failing tests**

```ts
// tool-pairing.test.ts
it("finds tool_use ids without results", ...);           // ["b"] when only "a" answered
it("appends one user message closing every dangling tool_use", ...);
// assistant [text, tool_use a, tool_use b] last => new last message role user,
// content [{type:"tool_result", tool_use_id:"a", is_error:true, content:"Not executed: x"}, {... "b" ...}]
it("does not modify the assistant message", ...);        // structuredClone before, toEqual after
it("is a no-op when nothing dangles", ...);

// loop.test.ts
it("closes dangling tool_use on max_tokens and runs no tool", ...);
// response [tool_use edit_file] stop max_tokens => stopReason "max_tokens",
// findUnpairedToolUses(result.messages) is [], edit tool execute not called
it("stops with max_cost before the next request once the cap is reached", ...);
// model claude-haiku-5-5, maxCostUsd 0.15, each turn has output_tokens 200_000 (= $0.10) and a tool_use
// => 2 requests, stopReason "max_cost", turn-2 tools not executed, history fully paired
it("throws before any request when maxCostUsd is set and the model has no price", ...);
// model "test-model", maxCostUsd 1 => rejects /no pricing/; createMessage not called
```

- [ ] **Step 2: Run to see them fail.** `pnpm vitest run packages/core/test/agent` -> FAIL.

- [ ] **Step 3: Implement** `tool-pairing.ts`, then in `loop.ts`: check `hasPricing` up front when `maxCostUsd` is set; after each response, if `totalCostUsd >= maxCostUsd`, close dangling uses with reason `"cost limit reached"` and return `"max_cost"`; for `max_tokens`, `refusal` and `other` stops, call `closeDanglingToolUses` with reason `"response stopped (<raw stop_reason>)"` before returning.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Update `docs/learn/agent-loop.md`** (limits section, line refs to `tool-pairing.ts`), then commit:

```bash
git add -A packages docs/learn
git commit -m "feat(core): add usd cap and close dangling tool_use on early stops"
```

---

### Task 4: Run read-only tools in parallel

Branch: `feat/parallel-tools` (from `feat/run-limits`).

**Files:**

- Modify: `packages/core/src/tools/types.ts` (add `readOnly`)
- Modify: `packages/core/src/tools/read-file.ts`, `list-files.ts` (`readOnly: true`), `edit-file.ts` (`readOnly: false`)
- Modify: `packages/core/src/agent/loop.ts`
- Test: `packages/core/test/agent/loop.test.ts`
- Create: `docs/learn/parallel-tool-calls.md`, INDEX row

**Interfaces:**

- Produces: `Tool.readOnly: boolean` (required on every tool). Unknown tool names count as read-only (they only return an error).

Execution rule: walk the turn's `tool_use` blocks in order and cut them into batches of consecutive read-only tools; a write tool is its own batch. Run each batch with `Promise.all`, batches one after another. Results keep `tool_use` order. `tool_call` events fire when a tool starts, `tool_result` when it ends.

- [ ] **Step 1: Write the concept note** `docs/learn/parallel-tool-calls.md` (parallel `tool_use` blocks in one response, all results in one user message, why reads can overlap and writes cannot), INDEX row, self-check questions.

- [ ] **Step 2: Write the failing tests** (custom `Tool`s defined in the test):

```ts
it("runs consecutive read-only tools concurrently", ...);
// two readOnly tools that each await a shared barrier resolved only when both have started;
// sequential execution would hang, so the test passes only in parallel (vitest timeout 1000 ms)
it("runs a write tool alone, after earlier reads and before later reads", ...);
// uses [r1, w, r2]: an execution log shows r1 end < w start, w end < r2 start
it("returns results in tool_use order even when a later read finishes first", ...);
// r1 resolves after r2; the tool_result message lists r1 then r2
```

- [ ] **Step 3: Run to see them fail**, implement the batching in `loop.ts` (keep `runTool` error wrapping), add `readOnly` to the three tools.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit**

```bash
git add -A packages docs/learn
git commit -m "feat(core): run read-only tool calls in parallel batches"
```

---

### Task 5: bash tool

Branch: `feat/bash-tool` (from `feat/parallel-tools`).

**Files:**

- Create: `packages/core/src/tools/bash.ts`
- Test: `packages/core/test/tools/bash.test.ts`
- Modify: `packages/core/src/index.ts` (export `bashTool`)
- Create: `docs/learn/shell-tool.md`, INDEX row

**Interfaces:**

- Produces: `bashTool: Tool` with `readOnly: false`, name `bash`, input `{ command: string; timeout_ms?: number }`.

Behavior (spec 5.4 plus anti-goals):

- Runs `bash -c <command>` in `ctx.cwd`, stdin ignored, `detached: true` (own process group).
- Child env = `process.env` minus every key starting with `ANTHROPIC_`.
- `timeout_ms` default 120000, max 600000; out of range or non-integer -> error result, nothing runs.
- Output = stdout and stderr interleaved in arrival order, then a line `exit code: N`. `isError` when the exit code is not 0 or on timeout.
- On the child's `exit` event, and on timeout, send `SIGKILL` to the process group (`process.kill(-pid, "SIGKILL")`, ignore `ESRCH`), so background children die and the tool never waits on their pipes. Timeout text: `Command timed out after ${ms} ms.`
- Output over 30000 characters: write the full text to `<cwd>/.htcode/tool-output/bash-<Date.now()>.txt`, create `<cwd>/.htcode/.gitignore` containing `*` if missing, and return the first 5000 characters, a line `[... N characters omitted. Full output: .htcode/tool-output/<file>. Use read_file with offset to see more.]`, then the last 15000 characters.
- `// ponytail: POSIX process groups only; Windows (Git Bash) handling comes after M7.`

- [ ] **Step 1: Write the concept note** `docs/learn/shell-tool.md` (why a shell tool, timeouts, output limits and spill files, killing process groups, not leaking secrets via env), INDEX row, questions.

- [ ] **Step 2: Write the failing tests** (each in a `makeTmp()` dir):

```ts
it("runs a command in cwd and reports the exit code", ...);    // "pwd" -> content contains tmp dir and "exit code: 0", isError false
it("marks non-zero exit as error and keeps stderr", ...);      // "echo oops >&2; exit 3" -> contains "oops", "exit code: 3", isError true
it("does not pass ANTHROPIC_* variables to the child", ...);   // set process.env.ANTHROPIC_API_KEY="x" in test; "echo [$ANTHROPIC_API_KEY]" -> contains "[]"
it("times out and kills the command", ...);                    // { command: "sleep 5", timeout_ms: 200 } -> isError, "timed out", returns in < 2 s
it("returns promptly and kills background children", ...);    // "sleep 30 & echo started" -> returns in < 2 s; `pgrep -f "sleep 30"` finds nothing afterwards
it("spills long output to a file with a preview", ...);        // "head -c 40000 /dev/zero | tr '\\0' a" -> content length < 21000, contains ".htcode/tool-output/", file holds 40000 'a'; .htcode/.gitignore is "*\n"
it("rejects a timeout above 600000 ms", ...);                  // isError, nothing executed
```

- [ ] **Step 3: Run to see them fail**, implement `bash.ts`, run again.

Run: `pnpm vitest run packages/core/test/tools/bash.test.ts`
Expected: PASS.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit**

```bash
git add -A packages docs/learn
git commit -m "feat(core): add bash tool with timeout, output spill and process-group kill"
```

---

### Task 6: glob and grep tools

Branch: `feat/search-tools` (from `feat/bash-tool`).

**Files:**

- Create: `packages/core/src/tools/glob.ts`, `packages/core/src/tools/grep.ts`
- Test: `packages/core/test/tools/glob.test.ts`, `packages/core/test/tools/grep.test.ts`
- Modify: `packages/core/src/index.ts`
- Create: `docs/learn/agentic-search.md`, INDEX row

**Interfaces:**

- Produces:
  - `globTool: Tool` (`readOnly: true`), input `{ pattern: string; path?: string }`; returns matching file paths relative to `cwd`, sorted, one per line; max 500 with a trailing `[N more matches not shown]`; `No files matched.` when empty.
  - `grepTool: Tool` (`readOnly: true`), input `{ pattern: string; path?: string; glob?: string; ignore_case?: boolean }`; `pattern` is a JavaScript regex; returns `relative/path:line: text` lines (text cut to 300 chars), max 200 matches with a trailing `[more matches not shown, narrow the pattern or path]`; `No matches.` when empty.

Shared rules: file listing via `fs.promises.glob` (`cwd` = the resolved search root, `exclude` skips `**/node_modules/**` and `**/.git/**`); every candidate goes through `resolveInsideCwd` and is skipped when null (symlink escape); `path` must resolve inside `cwd`. `grep` skips files over 1 MB and files with a NUL byte in the first 8 KB, and returns an error result for an invalid regex.

- [ ] **Step 1: Write the concept note** `docs/learn/agentic-search.md` (grep/glob + read instead of embeddings, why results are capped), INDEX row, questions.

- [ ] **Step 2: Write the failing tests** on a tmp tree `src/a.ts` ("const foo = 1"), `src/b.js` ("foo()"), `node_modules/x/i.js` ("foo"), `bin.dat` (contains `\0foo`), and `link -> <another tmp dir with foo.txt>` (symlink):

```ts
// glob
it("matches files relative to cwd, sorted", ...);       // "**/*.ts" -> "src/a.ts"
it("skips node_modules, .git and symlink escapes", ...); // "**/*" never lists node_modules/ or link/foo.txt
it("rejects a path outside cwd", ...);                   // path "../" -> isError
// grep
it("returns path:line: text for matches", ...);          // "foo" -> "src/a.ts:1: const foo = 1" and "src/b.js:1: foo()"
it("filters by glob and supports ignore_case", ...);     // glob "**/*.ts", pattern "FOO", ignore_case -> only src/a.ts
it("skips binary files, node_modules and symlink escapes", ...);
it("reports an invalid regex as an error", ...);         // pattern "(" -> isError
it("caps output at 200 matches", ...);                   // file with 250 matching lines -> 200 lines + cap note
```

- [ ] **Step 3: Run to see them fail**, implement both tools, run again -> PASS.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS. If `fs.promises.glob` prints an ExperimentalWarning on Node 22, that is acceptable (Node >= 22 floor; dev uses 26).

- [ ] **Step 5: Commit**

```bash
git add -A packages docs/learn
git commit -m "feat(core): add glob and grep tools"
```

---

### Task 7: CLI wiring, cost/cache output and the live M2 run

Branch: `feat/cli-m2` (from `feat/search-tools`).

**Files:**

- Modify: `packages/core/src/tools/registry.ts` (`defaultTools()` = read_file, list_files, glob, grep, edit_file, bash, in that fixed order)
- Modify: `packages/core/src/agent/system-prompt.ts`
- Modify: `packages/core/src/cli/args.ts`, `print.ts`, `main.ts`
- Test: `packages/core/test/cli/args.test.ts`, `print.test.ts`, `packages/core/test/tools/registry.test.ts`

**Interfaces:**

- Consumes: everything above.
- Produces: `CliOptions.maxCostUsd: number` (flag `--max-cost <usd>`, default `0.2`, must be a number > 0); `formatEvent` for `turn_usage`: `[turn N claude-haiku-5-5] in=I cache_read=R cache_write=W out=O $0.000123 (total $0.000456)` (cost shows `$?` when null, 6 decimals); `formatSummary(result: AgentResult): string`.

Summary lines printed after the run:

```
stop: <reason> | turns: N | cost: $X
tokens: in=I cache_read=R cache_write=W out=O | cache hit from turn 2: P%
unpaired tool_use: K
```

`P` = sum of `cache_read` over turns >= 2 divided by the sum of (`input + cache_read + cache_write`) over turns >= 2 (`-` when there is only one turn). The CLI keeps per-turn usage from the `turn_usage` events. Exit code 0 only when `stopReason` is `end_turn`, otherwise 1.

- [ ] **Step 1: Write the failing tests**

```ts
it("parses --max-cost and defaults to 0.2", ...);           // ["--max-cost","0.5","x"] -> 0.5; ["x"] -> 0.2
it("rejects a non-positive or non-numeric --max-cost", ...); // "0", "abc" -> { error }
it("formats turn_usage with cache fields and cost", ...);   // exact string as above
it("formats an unknown cost as $?", ...);
it("formats the summary with cache hit from turn 2", ...);  // turns: [{in 1000, r 0, w 900}, {in 100, r 900, w 50}] -> "cache hit from turn 2: 86%"
it("lists the six default tools in a fixed order", ...);    // names equal the order above
```

- [ ] **Step 2: Run to see them fail**, implement, update the system prompt to mention `bash` for running tests and commands, `grep`/`glob` for finding code, and to prefer them over guessing.

- [ ] **Step 3: Verify.** `pnpm test && pnpm typecheck` -> PASS. `pnpm exec prettier --check .` -> clean.

- [ ] **Step 4: Commit**

```bash
git add -A packages
git commit -m "feat(core): wire m2 tools into the cli and print cost and cache stats"
```

- [ ] **Step 5: STOP POINT - live run (author).** This spends API credit; the controller asks the author to run it:

```bash
pnpm htcode --cwd fixtures/m1-sample --debug "Run the tests with npm test, fix the failing test, then run the tests again to confirm they pass."
```

Done criteria (spec 8, M2): `unpaired tool_use: 0`, the agent ran `npm test` through `bash` at least twice, `stop: end_turn`, and `cache hit from turn 2` above 50%. Then restore the fixture: `git checkout fixtures/m1-sample`.
