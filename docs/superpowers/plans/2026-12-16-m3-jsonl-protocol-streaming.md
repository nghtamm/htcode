# M3: streaming and the JSONL protocol - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stream model output as it is generated and expose the agent as a headless process that speaks JSONL over stdio (thread/turn/item, approval requests, interrupt), so an external script can drive it without the UI.

**Architecture:** `@htcode/providers` gains a `ModelProvider` whose `stream()` yields a small common event stream. The hand-written loop in `@htcode/core` consumes it, keeps its history in a reusable `ThreadState`, and accepts an abort signal and an approval callback. A new package `@htcode/protocol` holds the wire types and the line codec; `packages/core/src/server/` maps loop events to protocol messages over stdin/stdout.

**Tech Stack:** TypeScript (strict, ESM NodeNext), Node >= 22.18, pnpm workspaces, vitest, tsx, `@anthropic-ai/sdk` 1.21. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-03-htcode-design.md` (sections 4.6, 5.1, 5.2, 5.3, 5.5, 8 row M3, 9, 11).

**New structure (approved by the author, 2026-12-21):**

```
packages/protocol/src/{types,codec,index}.ts   # planned in spec 5.1; no dependencies
packages/core/src/server/{server,translate,stdio,main}.ts
packages/core/src/{env,errors,debug-log}.ts    # moved out of cli/ because the server shares them
examples/drive-agent.mjs                       # the external script; imports nothing from the repo
```

Reference: Codex App Server (JSON-RPC shape without the `jsonrpc` field, `thread/start`, `turn/start`, `turn/interrupt`, `item/started`, `item/completed`, approval as a server-to-client request).

## Decisions

- **Naming.** In the protocol a _turn_ is one user message plus all agent work until it stops; one call to the model is a _request_. The M1/M2 loop calls a request a "turn" (`maxTurns`, `turn_usage`, `--max-turns`). Those names stay; only the server maps them (`maxRequestsPerTurn`, `request`, stop reason `max_requests`).
- **`eager_input_streaming` stays off.** With it on, the API stops validating tool input and the SDK's tolerant parser can return a silently shortened string. A cut `new_string` would still pass our type checks and `edit_file` would write it. The cost is that a large tool input arrives in one burst.
- **No retry after the first byte.** The SDK retries only before the stream starts. A stream that breaks later fails the turn; nothing from that response enters the history and the thread stays usable.
- **`capabilities` is deferred.** Spec 5.3 lists `stream()` plus `capabilities`. Nothing reads `capabilities` while there is one provider, so M3 adds only `stream()`; the field arrives with the second provider, after M7 (approved by the author, 2026-12-21).
- **Approval is a yes/no per call, no rules.** `edit_file` and `bash` ask, read-only tools do not. Rules, modes and path blocking are M5.
- **Not in M3:** session files and replay fixtures (M4), thinking summaries, diff items (M7), steering a running turn, listing or resuming threads.

## Global Constraints

- Default model `claude-haiku-5-5`, `max_tokens` 16000, `output_config.effort` default `"low"`, default cost cap 0.2 USD, default request cap 25. Never send `temperature`, `top_p` or `top_k`.
- `anthropic-version: 2026-10-21`; endpoint pinned to `https://api.anthropic.com`; `authToken: null`.
- Hand-written loop only. The `pre-write` hook blocks `toolRunner`, `tool_runner`, `maxSteps`, `stopWhen` under `packages/`.
- Only `packages/providers` depends on `@anthropic-ai/sdk`. `packages/protocol` depends on nothing. `protocol` never imports `core`.
- Assistant content is appended exactly as received, and only from a complete message. Never edit or delete an earlier message.
- Every `tool_use` gets exactly one `tool_result`; all results of one response go in one user message, in `tool_use` order.
- Every `item/started` is followed by exactly one `item/completed`, before the `turn/completed` of its turn.
- The server writes only protocol lines to stdout. Everything else goes to stderr.
- Anything that is not an explicit `accept` means the tool does not run.
- English everywhere except `docs/learn/` (Vietnamese, teach-concept template, written before the code). No em/en dash. Conventional Commits, no `Co-Authored-By`.
- One branch per task, stacked. Do not merge or push. At most 3 test-fix attempts per issue.

## Review Focus

1. The stream dies in the middle of a response (connection closed, or an SSE `error` event): the partial text must not enter the history, no tool may run, and the next turn on the same thread must work. (Tasks 1, 2, 6)
2. The user interrupts while `bash` runs and more tool calls wait: the process group dies, the waiting calls never start, and every `tool_use` still has a result. (Task 3)
3. The client closes stdin or dies while an approval is pending: the tool must not run and the server must exit with no child left. (Task 6)
4. Awkward bytes on the wire: U+2028 inside a string (Node's `readline` splits there, checked on Node 26), an emoji cut across two chunks, two messages in one chunk, a blank line. (Task 5)
5. A second turn starts on a thread whose cost cap is already used up, or whose last response was an empty refusal: no request is sent in the first case, and no empty assistant message is replayed in the second. (Task 2)

---

### Task 1: Streaming provider and live CLI output

Branch: `feat/streaming-provider` (from `main`; already holds this plan and the milestone switch).

**Files:**

- Create: `docs/learn/streaming.md`; add its row to `docs/learn/INDEX.md`
- Create: `packages/providers/src/provider.ts`
- Modify: `packages/providers/src/anthropic/client.ts`, `packages/providers/src/index.ts`
- Modify: `packages/core/src/agent/loop.ts`, `packages/core/src/cli/{debug-log,errors,main,print,run}.ts`, `packages/core/src/index.ts`
- Test: `packages/providers/test/client.test.ts`, `packages/core/test/agent/{helpers,loop.test}.ts`, `packages/core/test/cli/{debug-log,errors,print,run}.test.ts`

**Interfaces:**

- Produces (from `@htcode/providers`):

```ts
export type ModelStreamEvent =
  | { type: "message_start"; model: string; usage: Usage }
  | { type: "text_delta"; index: number; text: string } // index = content block index
  | { type: "message"; message: MessagesResponse }; // last event, exactly once

export interface ModelProvider {
  stream(req: MessagesRequest, opts?: { signal?: AbortSignal }): AsyncIterable<ModelStreamEvent>;
}

export function createAnthropicProvider(opts: AnthropicProviderOptions): ModelProvider;
```

- Produces (from `@htcode/core`): `RunAgentOptions.provider: ModelProvider` replaces `createMessage`; `AgentEvent` gains `{ type: "text_delta"; index: number; text: string }` and `assistant_text` gains `index: number`; `withDebugLog(inner: ModelProvider, dir, write?, warn?): ModelProvider`.
- Produces (test helper): `providerFrom(fn: (req: MessagesRequest) => Promise<MessagesResponse>): ModelProvider`, which yields `message_start`, one `text_delta` per text block, then `message`.
- Removed: `createAnthropicSender`, `AnthropicSenderOptions` (renamed `AnthropicProviderOptions`, same fields), `CreateMessageFn`.

- [ ] **Step 1: Write `docs/learn/streaming.md`**: SSE, the order `message_start` / `content_block_*` / `message_delta` / `message_stop`, why the loop still waits for the full message before running tools, why a broken stream is not retried, why `eager_input_streaming` is off.

- [ ] **Step 2: Write the failing provider tests.** The fake `fetch` returns an SSE body (`content-type: text/event-stream`) built by a local `sse(events)` helper; `maxRetries: 0`.

```ts
it("yields message_start, then text deltas in order, then the full message once", ...);
// deltas "Hel" + "lo" -> types ["message_start","text_delta","text_delta","message"]; message text "Hello"
it("sends stream: true and the M2 headers, and no sampling params", ...);
it("parses a tool_use input sent in several input_json_delta parts", ...);   // input deep-equals { path: "a.ts" }
it("keeps thinking blocks with their signature in the final message", ...);
it("rejects when the body ends before message_stop", ...);                   // no "message" event was yielded
it("rejects with APIError when an SSE error event arrives mid-stream", ...); // error.type === "overloaded_error"
it("rejects with APIUserAbortError when the signal aborts mid-stream", ...);
it("aborts the HTTP request when the consumer stops iterating early", ...);  // the fetch signal is aborted
```

- [ ] **Step 3: Run `pnpm vitest run packages/providers`** -> the new tests FAIL.

- [ ] **Step 4: Implement `createAnthropicProvider`** as an async generator over `client.messages.stream(req, { signal })`, then `yield { type: "message", message: await stream.finalMessage() }`. Keep the M2 client options and their comment unchanged. Run again -> PASS.

- [ ] **Step 5: Write the failing loop, log and print tests.** Convert existing tests mechanically with `providerFrom`; their assertions stay the same.

```ts
it("emits text_delta before assistant_text with the same index", ...);
it("appends nothing and runs no tool when the stream fails mid-response", ...); // runAgent rejects; messages = [user prompt]
it("adds the input tokens of a failed stream to the totals", ...);
// message_start usage input 100, then throw -> a turn_usage event with incomplete: true and usage.input_tokens 100
it("logs {request, error} when the stream fails after some deltas", ...);       // debug log
it("prints a mid-stream error without 'API error 0'", ...);                     // "API error overloaded_error: ..."
```

`turn_usage` gains `incomplete: boolean`: true when the stream ended early, so the cost shown is a lower bound.

- [ ] **Step 6: Implement.** The loop reads the stream with `for await`, emits `text_delta`, and uses the last `message` event exactly where `response` was used before. A stream that ends without a `message` event throws `Error("model stream ended without a message")`. The CLI writes deltas with `process.stdout.write` and prints only a newline on `assistant_text`, so text is not printed twice.

- [ ] **Step 7: Verify.** `pnpm test && pnpm typecheck && pnpm exec prettier --check .` -> PASS.

- [ ] **Step 8: Commit** `feat(providers): stream model output through a ModelProvider`

---

### Task 2: A thread that lives across turns

Branch: `feat/thread-state` (from `feat/streaming-provider`).

**Files:**

- Create: `packages/core/src/agent/thread-state.ts`
- Modify: `packages/core/src/agent/loop.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/agent/thread-state.test.ts`

**Interfaces:**

- Produces:

```ts
export interface ThreadState {
  readonly cwd: string;
  readonly system: string; // built once, so the cached prefix never changes
  readonly messages: MessageParam[];
  readonly readFiles: Set<string>;
  readonly totalUsage: AgentResult["totalUsage"];
  totalCostUsd: number | null;
}
export function createThreadState(cwd: string): ThreadState;
```

- `RunAgentOptions.thread?: ThreadState`. Without it `runAgent` creates one from `cwd`, so the CLI is unchanged. With it, `thread.cwd` is used and `cwd` is ignored. `AgentResult` totals are thread totals; `turns` counts only this run. `maxCostUsd` caps the thread total.

- [ ] **Step 1: Write the failing tests**

```ts
it("sends the first turn's history unchanged as a prefix of the second turn", ...); // deep-equal slice, same system string
it("remembers files read in an earlier turn", ...);          // turn 1 read_file, turn 2 edit_file succeeds
it("adds usage and cost across turns", ...);
it("returns max_cost without a request when the cap is already used up", ...); // provider not called, prompt not appended
it("keeps the thread usable after a failed stream", ...);    // turn 1 rejects, turn 2 sends both user messages
it("does not append an assistant message with empty content", ...); // refusal with content [] -> last message is the user prompt
```

- [ ] **Step 2: Run `pnpm vitest run packages/core/test/agent/thread-state.test.ts`** -> FAIL.

- [ ] **Step 3: Implement**: move the loop's local history, totals, `readFiles` and system prompt into `ThreadState`; check the cap before the prompt is appended. Run again -> PASS.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit** `feat(core): keep agent history in a reusable thread state`

---

### Task 3: Interrupt a running turn

Branch: `feat/interrupt` (from `feat/thread-state`).

**Files:**

- Create: `docs/learn/cancellation.md`; add its row to `INDEX.md`
- Modify: `packages/core/src/agent/loop.ts`, `packages/core/src/tools/{types,bash}.ts`
- Test: `packages/core/test/agent/interrupt.test.ts`, `packages/core/test/tools/bash.test.ts`

**Interfaces:**

- `RunAgentOptions.signal?: AbortSignal`; `ToolContext.signal?: AbortSignal`; `StopReason` gains `"interrupted"`.
- The `tool_result` event gains `status: ToolCallStatus`, where `type ToolCallStatus = "completed" | "failed" | "declined" | "interrupted"`. `isError` stays.

Behavior by moment of the abort:

| Moment                   | Result                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Model is streaming       | Response dropped from the history, usage counted as `incomplete`, return `interrupted`    |
| A tool is running        | `bash` kills its process group and returns an error; other tools finish; results are kept |
| Tool calls still waiting | Not started; each gets `is_error` with `Not executed: interrupted by the user`            |
| Before a request         | No request is sent                                                                        |

- [ ] **Step 1: Write `docs/learn/cancellation.md`**: `AbortController`, who listens to the signal, why history must stay valid after a stop, why tokens already generated are still billed.

- [ ] **Step 2: Write the failing tests**

```ts
it("returns interrupted and drops the partial response when aborted mid-stream", ...);
it("pairs every tool_use when aborted during the first of three writes", ...);  // findUnpairedToolUses = []; tools 2, 3 not executed
it("sends no request when the signal is already aborted", ...);
it("continues the thread after an interrupt", ...);
// bash
it("kills the process group when the signal aborts", ...);   // "sleep 30 & echo $!; wait" -> child pid is gone, returns < 2 s
it("does not start the command when the signal is already aborted", ...);
```

- [ ] **Step 3: Run to see them fail**, then implement. `bash` adds one `abort` listener, removes it in `finish`, and adds the line `Command interrupted by the user.` to its output. Run again -> PASS.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit** `feat(core): interrupt a running turn without breaking history`

---

### Task 4: Approval callback in the loop

Branch: `feat/approval` (from `feat/interrupt`).

**Files:**

- Create: `docs/learn/human-in-the-loop.md`; add its row to `INDEX.md`
- Modify: `packages/core/src/agent/loop.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/agent/approval.test.ts`

**Interfaces:**

```ts
export interface ApprovalCall {
  id: string;
  name: string;
  input: unknown;
}
export type ApprovalDecision = { decision: "accept" } | { decision: "decline"; reason?: string };
export type RequestApprovalFn = (
  call: ApprovalCall,
  signal?: AbortSignal,
) => Promise<ApprovalDecision>;
```

- `RunAgentOptions.requestApproval?: RequestApprovalFn`. Asked only for known tools with `readOnly: false`. Without the callback nothing is asked, so the CLI behaves as in M2.
- Event order per call: `tool_call`, approval, `tool_result`.
- A decline becomes a `tool_result` with `is_error: true`, text `Declined by the user.` plus ` Reason: <reason>` when given, status `declined`. The loop continues so the model can try something else.

- [ ] **Step 1: Write `docs/learn/human-in-the-loop.md`**: where the approval sits in the loop, why a decline is a tool result and not an exception, why the default is "no", what M5 adds.

- [ ] **Step 2: Write the failing tests**

```ts
it("asks for edit_file and bash, never for read-only or unknown tools", ...);
it("does not execute a declined tool and tells the model why", ...);
it("treats a callback that throws as a decline", ...);
it("treats any value other than accept as a decline", ...);       // { decision: "yes" } as never
it("stops waiting for an approval when interrupted", ...);         // callback never resolves; status "interrupted"
```

- [ ] **Step 3: Run to see them fail**, implement, run again -> PASS.

- [ ] **Step 4: Verify.** `pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit** `feat(core): ask for approval before write tools`

---

### Task 5: The protocol package

Branch: `feat/protocol` (from `feat/approval`).

**Files:**

- Create: `docs/learn/agent-protocol.md`; add its row to `INDEX.md`
- Create: `packages/protocol/{package.json,tsconfig.json}`, `packages/protocol/src/{types,codec,index}.ts`
- Modify: root `package.json` (`typecheck` covers the new package), `CLAUDE.md` (one architecture line)
- Test: `packages/protocol/test/codec.test.ts`

**Interfaces - messages** (one JSON object per line, UTF-8, `\n`; field names camelCase):

| Direction        | Message                                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| client -> server | `{id, method: "thread/start", params: {cwd, model?, effort?, maxCostUsd?, maxRequestsPerTurn?, approvalPolicy?}}` -> `{id, result: {threadId}}` |
| client -> server | `{id, method: "turn/start", params: {threadId, text}}` -> `{id, result: {turnId}}`, sent at once, before the turn runs                          |
| client -> server | `{id, method: "turn/interrupt", params: {threadId}}` -> `{id, result: {}}`                                                                      |
| server -> client | `{id, method: "item/requestApproval", params: {threadId, turnId, itemId, tool, input}}` -> `{id, result: {decision, reason?}}`                  |
| server -> client | notifications `{method, params}`: see below                                                                                                     |

```ts
export const PROTOCOL_VERSION = 1;
export type ApprovalPolicy = "ask" | "never"; // default "ask"
export type ItemStatus = "in_progress" | "completed" | "failed" | "declined" | "interrupted";
export type ThreadItem =
  | { id: string; type: "user_message"; text: string }
  | { id: string; type: "agent_message"; text: string; status: ItemStatus }
  | {
      id: string;
      type: "tool_call";
      tool: string;
      input: unknown;
      status: ItemStatus;
      output: string | null;
    };
export interface TurnResult {
  id: string;
  status: "completed" | "interrupted" | "failed";
  stopReason: "end_turn" | "max_requests" | "max_tokens" | "max_cost" | "refusal" | "other" | null; // null unless completed
  error: { kind: string; message: string } | null; // set when failed
}
export interface NotificationParams {
  "thread/started": { threadId: string; protocolVersion: number; model: string; cwd: string };
  "turn/started": { threadId: string; turnId: string };
  "item/started": { threadId: string; turnId: string; item: ThreadItem };
  "item/delta": { threadId: string; turnId: string; itemId: string; text: string };
  "item/completed": { threadId: string; turnId: string; item: ThreadItem };
  "usage/updated": {
    threadId: string;
    turnId: string;
    request: number;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number | null;
    totalCostUsd: number | null;
    incomplete: boolean;
  };
  "turn/completed": { threadId: string; turn: TurnResult };
}
```

**Interfaces - codec:**

- `encodeMessage(msg: unknown): string`: JSON plus `\n`, with U+2028 and U+2029 escaped so a client that uses `readline` is safe.
- `class LineSplitter { push(chunk: string): string[] }`: splits on `\n` only, drops a trailing `\r`, skips blank lines, keeps the unfinished rest.
- `parseClientMessage(line: string): { ok: true; message: ClientMessage } | { ok: false; id: string | number | null; error: RpcError }`, where `ClientMessage` is a typed request (union over `method`) or a response `{ id, result?, error? }`.
- `RpcError = { code: number; message: string }` and the codes `-32700` not JSON, `-32600` not a valid message, `-32601` unknown method, `-32602` wrong params, `-32000` request refused in the current state.

- [ ] **Step 1: Write `docs/learn/agent-protocol.md`**: thread/turn/item, request vs notification, why an approval is a request from the server, why JSONL over stdio, how this compares with MCP's stdio transport.

- [ ] **Step 2: Write the failing tests**

```ts
it("round-trips a string with newline, U+2028 and emoji as one line", ...);
it("splits two messages in one chunk and joins one message cut across chunks", ...);
it("skips blank lines and accepts CRLF", ...);
it("accepts each of the three methods with valid params", ...);
it.each([...])("rejects %s with code %i", ...);
// "{" -32700 | "[]" -32600 | {id:1} without method, result or error -32600 | method "x/y" -32601
// thread/start without cwd -32602 | effort "huge" -32602 | maxCostUsd 0 -32602 | turn/start text "" -32602
it("returns the request id in the error when the line had one, else null", ...);
```

- [ ] **Step 3: Run to see them fail**, implement with hand-written checks (no schema library), run again -> PASS.

- [ ] **Step 4: Verify.** `pnpm install && pnpm test && pnpm typecheck` -> PASS.

- [ ] **Step 5: Commit** `feat(protocol): add thread, turn and item messages with a jsonl codec`

---

### Task 6: The stdio server

Branch: `feat/server` (from `feat/protocol`).

**Files:**

- Move: `packages/core/src/cli/{errors,debug-log}.ts` to `packages/core/src/`, with their tests
- Create: `packages/core/src/env.ts` (`loadApiKey(repoRoot: string): string | undefined`, taken from `cli/main.ts`)
- Create: `packages/core/src/server/{server,translate,stdio,main}.ts`
- Modify: `packages/core/package.json` (add `@htcode/protocol`), root `package.json` (script `htcode:server`), `packages/core/src/cli/main.ts`
- Test: `packages/core/test/server/{translate,server,stdio}.test.ts`

**Interfaces:**

- `createTranslator(ids: { threadId: string; turnId: string }, nextItemId: () => string, notify: NotifyFn): { onEvent(e: AgentEvent): void; close(status: "failed" | "interrupted"): void }`. `NotifyFn = <M extends keyof NotificationParams>(method: M, params: NotificationParams[M]) => void`. `close` completes every item still open.
- `createServer(opts: { provider: ModelProvider; write: (line: string) => void; tools?: Tool[] }): { handleLine(line: string): void; shutdown(): Promise<void> }`.
- `runStdioServer(opts: { provider: ModelProvider; stdin: Readable; stdout: Writable }): Promise<void>`, resolved once stdin has ended and shutdown is done.

Rules:

- A tool call's item id is its `tool_use` id; other items use a per-thread counter (`item_1`, `item_2`...).
- One running turn per thread: a second `turn/start` gets `-32000`. Several threads may run at once. `turn/interrupt` with no running turn gets `-32000`.
- `thread/start` gets `-32602` when `cwd` is not a directory or the model has no price.
- An approval response with an unknown id is ignored; one with `error` or an unknown `decision` counts as decline.
- Stdin end, or an `EPIPE` on stdout, means the client is gone: abort every turn, wait at most 2 s, call `killAllBashGroups()`, exit 0. SIGINT, SIGTERM and SIGHUP behave as in the CLI.
- `main.ts` sends `console.log` to stderr before anything else runs. `--debug` writes the same logs as the CLI.

- [ ] **Step 1: Move the shared files**, run `pnpm test` -> still PASS, commit `refactor(core): move env, errors and debug log out of the cli`.

- [ ] **Step 2: Write the failing translator tests**

```ts
it("opens one agent_message per text block and completes it with the full text", ...);
it("maps a tool call to item/started and item/completed with output and status", ...);
it("close() completes a half-streamed message with the text received so far", ...);
it("pairs every item/started with one item/completed for a scripted run with parallel tools", ...);
```

- [ ] **Step 3: Write the failing server tests** (in memory, scripted provider)

```ts
it("runs thread/start, turn/start and ends with turn/completed", ...); // full ordered list of methods asserted
it("answers turn/start before turn/started", ...);
it("waits for the approval and runs the tool only after accept", ...);
it("does not run the tool on decline, error response or unknown decision", ...);
it("never asks when approvalPolicy is never", ...);
it("interrupts a running turn and then accepts a new one", ...);
it("reports a failed stream as turn/completed failed and stays usable", ...);
it("rejects a second turn/start while one runs", ...);
it("shutdown during a pending approval does not run the tool", ...);
```

- [ ] **Step 4: Write the failing stdio test** with `PassThrough` streams: a command split over two chunks in the middle of an emoji is handled; ending stdin resolves `runStdioServer`; every stdout line parses as JSON.

- [ ] **Step 5: Run to see them fail**, implement, run again -> PASS.

- [ ] **Step 6: Verify.** `pnpm test && pnpm typecheck && pnpm exec prettier --check .` -> PASS. Without a key: `env -u ANTHROPIC_API_KEY` in a copy with no `.env` prints the missing-key message on stderr, nothing on stdout, exit 1.

- [ ] **Step 7: Commit** `feat(core): serve the agent over jsonl stdio`

---

### Task 7: The external script and the live M3 run

Branch: `feat/drive-script` (from `feat/server`).

**Files:**

- Create: `examples/drive-agent.mjs`
- Create: `packages/core/test/server/fake-server.ts` (calls `runStdioServer` with a scripted provider)
- Test: `packages/core/test/server/drive-agent.test.ts`
- Modify: `docs/learn/*.md` of this milestone (real `path:line` references)

**Interfaces:**

- `node examples/drive-agent.mjs --cwd <dir> [--yes] [--interrupt-after <ms>] "<prompt>" ["<second prompt>" ...]`. Each prompt is one turn on the same thread.
- It uses Node built-ins only, spawns `process.execPath --import tsx packages/core/src/server/main.ts`, prints deltas live and one line per tool call, asks `y/n` for approvals (`--yes` accepts all; a closed stdin means no), sends `turn/interrupt` `<ms>` after the first tool call starts when `--interrupt-after` is given, and ends with a line `turns: N | items: started S, completed C | cost: $X`. Exit 0 only if every turn completed with `end_turn`.
- The env variable `HTCODE_SERVER` replaces the server entry path; the test uses it.

- [ ] **Step 1: Write the failing end-to-end test.** Run the real script as a child process against `fake-server.ts` in a temporary copy of `fixtures/m1-sample`. The scripted provider reads `src/sum.js`, edits it, runs `npm test` through `bash`, then ends.

```ts
it("drives a full task over stdio and fixes the file", ...);       // exit 0, file changed, started === completed
it("leaves the file unchanged when approvals are declined", ...);  // stdin "n"
it("leaves no server process behind after the script exits", ...);
```

- [ ] **Step 2: Run to see it fail**, write the script, run again -> PASS.

- [ ] **Step 3: Verify.** `pnpm test && pnpm typecheck && pnpm exec prettier --check .` -> PASS.

- [ ] **Step 4: Commit** `feat: add an external script that drives the agent over jsonl`

- [ ] **Step 5: STOP POINT - live runs (author).** They spend API credit, so the author runs them:

```bash
node examples/drive-agent.mjs --cwd fixtures/m1-sample "Run the tests with npm test, fix the failing test, then run the tests again." "Which file did you change, and why?"
```

```bash
node examples/drive-agent.mjs --cwd fixtures/m1-sample --yes --interrupt-after 3000 "Run: sleep 60"
```

Done criteria (spec 8, M3):

1. The first run fixes the test with no UI: text appears while it is generated, each write asks for approval, the second prompt is answered from the first turn's history, `started` equals `completed`.
2. The second run stops within about 2 s of the interrupt and `pgrep -f "sleep 60"` prints nothing.

Then restore the fixture: `git restore fixtures/m1-sample`.
