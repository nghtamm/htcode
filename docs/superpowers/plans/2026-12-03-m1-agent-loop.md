# htcode M1 - Vòng lặp agent tối thiểu (CLI) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Một CLI `htcode` chạy vòng lặp agent tự viết trên Messages API (gọi bằng `fetch` thuần) với 3 tool `read_file`, `list_files`, `edit_file`, đủ để tự sửa một test đang fail; kèm harness của repo (CLAUDE.md, rule, hook, reviewer, teach-concept) và sổ tay học tập.

**Architecture:** Monorepo pnpm với 2 package ở M1: `@htcode/providers` (kiểu dữ liệu Messages API viết tay + hàm gọi API bằng `fetch`) và `@htcode/core` (tool, vòng lặp agent, CLI). `core` phụ thuộc `providers`, không chiều ngược lại. Package `protocol` và `apps/desktop` chưa tạo (M3, M4).

**Tech Stack:** Node >= 22, pnpm workspaces, TypeScript (strict, ESM), vitest, tsx, prettier. Không dùng `@anthropic-ai/sdk` ở M1.

**Spec:** `docs/superpowers/specs/2026-12-03-htcode-design.md`

## Global Constraints

- Gọi API: `POST https://api.anthropic.com/v1/messages`, header `x-api-key`, `anthropic-version: 2026-10-21`, `content-type: application/json`. Không gửi `temperature`, `top_p`, `top_k` (400 trên version này).
- Model mặc định `claude-haiku-5-5`, `max_tokens` 16000, `output_config: { effort: "low" }` (tiết kiệm credit; đổi được qua cờ CLI).
- Haiku 5.5 bật thinking mặc định: block `thinking` trong response phải được gửi lại **nguyên vẹn, đúng thứ tự** trong lịch sử. Không sửa, không lọc nội dung assistant.
- Mọi `tool_use` phải có đúng một `tool_result` cùng `tool_use_id`; mọi `tool_result` của một lượt nằm trong **một** user message, theo thứ tự `tool_use`. Tool lỗi trả `is_error: true`, không bỏ.
- Không dùng vòng lặp có sẵn của SDK nào (`toolRunner`, `tool_runner`, `maxSteps`, `stopWhen`).
- Tool chỉ thao tác bên trong thư mục làm việc (`cwd`); đường dẫn ra ngoài bị từ chối.
- API key đọc từ biến môi trường `ANTHROPIC_API_KEY` (cho phép nạp từ `.env` qua `process.loadEnvFile`). `.env` trong `.gitignore`; chỉ commit `.env.example`.
- Tài liệu không dùng em dash / en dash. Sổ tay `docs/learn/` viết tiếng Việt, keyword tiếng Anh.
- Commit: Claude tự commit, Conventional Commits, có thể kèm thân `- ...`; không có dòng `Co-Authored-By`. Git identity đặt local trong repo: `user.name CeleX`, `user.email tachibanakanade2003@gmail.com` (giống các repo cá nhân đã revamp).
- Giới hạn 3 lần test-sửa cho mỗi vấn đề; lần thứ 3 vẫn lỗi thì dừng, ghi lại hướng đã thử, đổi cách tiếp cận.
- Concept AI mới: tạo `docs/learn/<concept>.md` theo skill `teach-concept` **trước** khi viết code dùng concept đó, cập nhật `docs/learn/INDEX.md`.

## Review Focus

1. **Đường dẫn ra ngoài `cwd`** (`../../etc/passwd`, đường dẫn tuyệt đối, symlink trỏ ra ngoài): tool phải trả `is_error` và không đọc/ghi. Test ở Task 4.
2. **Model gửi input sai schema** (thiếu `path`, `old_string` không phải string, tên tool không tồn tại): trả `tool_result` `is_error` mô tả lỗi, vòng lặp chạy tiếp. Test ở Task 4 và Task 5.
3. **Lỗi API** (401 key sai, 429 rate limit, 529 overloaded, mất mạng): CLI in một dòng rõ ràng (status + message), exit code 1, không in stack trace. Test ở Task 3 và Task 6.
4. **Response bị cắt** (`stop_reason: "max_tokens"` khi đang có `tool_use`) hoặc `stop_reason: "refusal"`: vòng lặp dừng với lý do tương ứng, không chạy tool dở. Test ở Task 5.
5. **File lớn / nhị phân**: `read_file` mặc định tối đa 2000 dòng, cắt dòng dài hơn 2000 ký tự, file nhị phân trả `is_error`. Test ở Task 4.

---

## Cấu trúc repo sau M1 (để tác giả review)

Đối chiếu: pi tách `ai` (gọi model) khỏi `agent`/`coding-agent`; OpenCode và T3 Code dùng monorepo `packages/*` (+ `apps/*` về sau); Crush gom theo trách nhiệm (`agent`, `tools`, `permission`...). htcode theo cùng tinh thần, chỉ tạo những gì M1 cần.

```
htcode/
├── package.json                 # private, scripts: test, typecheck, format, htcode
├── pnpm-workspace.yaml          # packages/*
├── tsconfig.base.json           # strict, ES2022, NodeNext
├── vitest.config.ts             # chạy test mọi package + tests/ ở gốc
├── .prettierrc  .gitignore  .env.example  .nvmrc
├── CLAUDE.md                    # mục tiêu, kiến trúc, mốc hiện tại, lệnh, rule
├── .claude/
│   ├── settings.json            # khai báo hook
│   ├── hooks/                   # pre-bash.mjs, pre-write.mjs, post-write.mjs, stop-learn.mjs
│   ├── agents/reviewer.md
│   └── skills/teach-concept/SKILL.md
├── tests/hooks.test.ts          # test 4 hook
├── docs/
│   ├── learn/INDEX.md (+ các file concept)
│   └── superpowers/{specs,plans}/
├── fixtures/m1-sample/          # repo mẫu có 1 test fail, dùng cho tiêu chí xong M1
└── packages/
    ├── providers/               # @htcode/providers
    │   ├── src/index.ts
    │   ├── src/anthropic/types.ts     # kiểu Messages API viết tay (M2 thay bằng SDK)
    │   ├── src/anthropic/client.ts    # createMessage() bằng fetch
    │   └── test/client.test.ts
    └── core/                    # @htcode/core
        ├── src/index.ts
        ├── src/tools/{types.ts,paths.ts,read-file.ts,list-files.ts,edit-file.ts,registry.ts}
        ├── src/agent/{loop.ts,system-prompt.ts}
        ├── src/cli/{args.ts,main.ts,print.ts}
        └── test/{tools/*.test.ts,agent/loop.test.ts,cli/args.test.ts}
```

---

### Task 1: Khung monorepo + git

**Files:**

- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `.prettierrc`, `.gitignore`, `.env.example`, `.nvmrc`
- Create: `packages/providers/{package.json,tsconfig.json,src/index.ts}`, `packages/core/{package.json,tsconfig.json,src/index.ts}`
- Test: `packages/core/test/smoke.test.ts`

**Interfaces:**

- Produces: package `@htcode/providers` và `@htcode/core` (ESM, `"type": "module"`, export từ `src/index.ts`, chạy TS trực tiếp qua tsx, không bước build ở M1). Script gốc: `pnpm test` (vitest run), `pnpm typecheck` (`tsc --noEmit -p` từng package), `pnpm format`, `pnpm htcode` (`tsx packages/core/src/cli/main.ts`).

- [ ] **Step 1:** `git init`, đặt `git config user.name CeleX`, `git config user.email tachibanakanade2003@gmail.com` (local). `.gitignore` gồm `node_modules/`, `.env`, `.htcode/`, `coverage/`. `.env.example` chứa `ANTHROPIC_API_KEY=`. `.nvmrc` = `22`.
- [ ] **Step 2:** Tạo workspace pnpm và 2 package rỗng; `core` khai báo dependency `"@htcode/providers": "workspace:*"`. Dev deps ở gốc: `typescript`, `vitest`, `tsx`, `prettier`, `@types/node`.
- [ ] **Step 3: Viết smoke test** `packages/core/test/smoke.test.ts`: `import * as core from "../src/index.js"; expect(core).toBeDefined()`.
- [ ] **Step 4:** Chạy `pnpm install && pnpm test && pnpm typecheck`. Expected: 1 test PASS, typecheck exit 0.
- [ ] **Step 5: Commit** `chore: scaffold pnpm monorepo with providers and core packages`.

### Task 2: Harness của repo (CLAUDE.md, rule, hook, reviewer, teach-concept)

**Files:**

- Create: `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/{pre-bash.mjs,pre-write.mjs,post-write.mjs,stop-learn.mjs}`, `.claude/agents/reviewer.md`, `.claude/skills/teach-concept/SKILL.md`, `docs/learn/INDEX.md`
- Test: `tests/hooks.test.ts`

**Interfaces:**

- Produces: mỗi file hook export một hàm thuần để test + phần `main` đọc JSON từ stdin. Quy ước exit: `0` cho qua, `2` chặn (lý do in ra stderr để Claude đọc).
  - `pre-bash.mjs`: `export function checkBash(input: {tool_input: {command: string}}): {block: boolean, reason?: string}`
  - `pre-write.mjs`: `export function checkWrite(input: {tool_name: "Edit"|"Write", tool_input: {file_path: string, content?: string, new_string?: string}}): {block: boolean, reason?: string}`
  - `post-write.mjs`: `export function checkDashes(text: string): number[]` (số dòng chứa `—` hoặc `–`); phần `main` với file `.ts/.tsx` chạy `prettier --write <file>` rồi `tsc --noEmit -p <package>`, lỗi tsc thì exit 2 kèm output.
  - `stop-learn.mjs`: `export function needsLearnNote(changedPaths: string[]): boolean`; `main` lấy `changedPaths` từ `git status --porcelain`, và **exit 0 ngay nếu input có `stop_hook_active: true`** (tránh lặp vô hạn).

- [ ] **Step 1: Viết test** `tests/hooks.test.ts`:
  - `checkBash({tool_input:{command:'git commit -m "x\n\nCo-Authored-By: Claude <a@b>"'}}).block === true`; `checkBash({tool_input:{command:'git commit -m "feat: x"'}}).block === false`; `checkBash({tool_input:{command:"git add .env"}}).block === true`; `checkBash({tool_input:{command:"git add .env.example"}}).block === false`.
  - `checkWrite` chặn khi `file_path` kết thúc bằng `/.env`; không chặn `.env.example`; chặn khi nội dung khớp `/sk-ant-[A-Za-z0-9_-]{10,}/`; chặn khi `file_path` chứa `/packages/` và nội dung khớp `/\b(toolRunner|tool_runner|maxSteps|stopWhen)\b/`; không chặn cùng nội dung đó trong `docs/learn/x.md`.
  - `checkDashes("a\nb — c\nd–e") ` trả `[2, 3]`; `checkDashes("a - b")` trả `[]`.
  - `needsLearnNote(["packages/core/src/agent/loop.ts"]) === true`; `needsLearnNote(["packages/core/src/agent/loop.ts","docs/learn/agent-loop.md"]) === false`; `needsLearnNote(["CLAUDE.md"]) === false`.
- [ ] **Step 2:** Chạy `pnpm vitest run tests/hooks.test.ts`. Expected: FAIL (module chưa có).
- [ ] **Step 3:** Viết 4 hook. `.claude/settings.json` khai báo: `PreToolUse` matcher `Bash` -> `pre-bash.mjs`, matcher `Edit|Write` -> `pre-write.mjs`; `PostToolUse` matcher `Edit|Write` -> `post-write.mjs`; `Stop` -> `stop-learn.mjs`. Lệnh dạng `node "$CLAUDE_PROJECT_DIR/.claude/hooks/<file>.mjs"`. (`stop-learn` dùng `git status` làm xấp xỉ "trong lượt": ghi chú `ponytail:` trong file.)
- [ ] **Step 4:** Chạy lại test. Expected: PASS.
- [ ] **Step 5:** Viết `CLAUDE.md` (ngắn, dưới 80 dòng): mục tiêu htcode, kiến trúc 2 package hiện tại, mốc hiện tại M1, lệnh (`pnpm test`, `pnpm typecheck`, `pnpm htcode "<prompt>"`), và các rule từ Global Constraints (sổ tay học tập, không vòng lặp có sẵn, phạm vi mốc + danh sách phi mục tiêu trỏ về spec mục 2, giới hạn 3 lần, commit, không em dash, đề xuất cấu trúc trước khi tạo package/thư mục mới).
- [ ] **Step 6:** Viết `.claude/skills/teach-concept/SKILL.md` với khung file concept đúng spec mục 6 (Keyword, Giải thích ngắn 5-10 dòng, Trong code của mình, Tài liệu gốc, 2-3 câu hỏi tự kiểm tra, Ngày/mốc) và bước cập nhật `INDEX.md`; sau khi tạo, hỏi tác giả 2-3 câu kiểm tra. Viết `.claude/agents/reviewer.md` (frontmatter `name: reviewer`, `tools: Read, Grep, Glob, Bash`, chỉ đọc) với 2 phần kiểm tra theo spec mục 7. Tạo `docs/learn/INDEX.md` (bảng rỗng: STT, Concept, File, Mốc, Ngày).
- [ ] **Step 7:** Chạy `pnpm test`. Expected: PASS toàn bộ.
- [ ] **Step 8: Commit** `chore: add claude code harness with hooks, reviewer and teach-concept`.

### Task 3: `@htcode/providers` - kiểu Messages API + `createMessage` bằng `fetch`

**Files:**

- Create: `packages/providers/src/anthropic/types.ts`, `packages/providers/src/anthropic/client.ts`; Modify: `packages/providers/src/index.ts`
- Create: `docs/learn/messages-api.md`, `docs/learn/function-calling.md`; Modify: `docs/learn/INDEX.md`
- Test: `packages/providers/test/client.test.ts`

**Interfaces:**

- Produces (export từ `@htcode/providers`):
  - Kiểu: `TextBlock {type:"text"; text:string}`, `ThinkingBlock {type:"thinking"; thinking:string; signature?:string}` (cho phép thêm trường lạ, giữ nguyên khi gửi lại), `ToolUseBlock {type:"tool_use"; id:string; name:string; input:unknown}`, `ToolResultBlock {type:"tool_result"; tool_use_id:string; content:string; is_error?:boolean}`, `AssistantBlock = TextBlock|ThinkingBlock|ToolUseBlock|{type:string; [k:string]:unknown}`, `MessageParam {role:"user"|"assistant"; content:string|Array<TextBlock|ToolResultBlock|AssistantBlock>}`, `ToolDefinition {name; description; input_schema: object}`, `MessagesRequest {model; max_tokens; system?: string; messages: MessageParam[]; tools?: ToolDefinition[]; output_config?: {effort?: "low"|"medium"|"high"|"xhigh"|"max"}}`, `Usage {input_tokens:number; output_tokens:number; cache_read_input_tokens?:number; cache_creation_input_tokens?:number}`, `MessagesResponse {id; model; content: AssistantBlock[]; stop_reason: string; usage: Usage}`.
  - `class AnthropicHttpError extends Error { constructor(status: number, errorType: string, message: string); status: number; errorType: string }`
  - `createMessage(req: MessagesRequest, opts: {apiKey: string; fetch?: typeof fetch; baseUrl?: string}): Promise<MessagesResponse>`

- [ ] **Step 1:** Theo skill `teach-concept`, tạo `docs/learn/messages-api.md` (cấu trúc request/response, role, content block, `stop_reason`, header `anthropic-version`) và `docs/learn/function-calling.md` (khai báo tool bằng `input_schema`, `tool_use` -> chạy -> `tool_result`, `is_error`). Nguồn: https://platform.claude.com/docs/en/api/messages và https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview. Cập nhật `INDEX.md`, hỏi tác giả câu kiểm tra.
- [ ] **Step 2: Viết test** `client.test.ts` với `fetch` giả:
  - `createMessage` gửi đúng URL `https://api.anthropic.com/v1/messages`, method POST, header `x-api-key: "k"`, `anthropic-version: "2026-10-21"`, `content-type: "application/json"`; body JSON bằng đúng `req` và không có khóa `temperature`.
  - Response 200 được trả về nguyên vẹn, kể cả block có `type` lạ (`{type:"server_thing", x:1}`) và block `thinking` có `signature`.
  - Response 401 `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}` ném `AnthropicHttpError` với `status === 401`, `errorType === "authentication_error"`, `message` chứa `"invalid x-api-key"`.
  - Response 529 body không phải JSON ném `AnthropicHttpError` với `status === 529`, `errorType === "unknown"`.
  - `fetch` ném lỗi mạng -> `createMessage` ném `AnthropicHttpError` với `status === 0`, `errorType === "network_error"`.
- [ ] **Step 3:** Chạy `pnpm vitest run packages/providers`. Expected: FAIL.
- [ ] **Step 4:** Viết `types.ts` và `createMessage` trong `client.ts` (`opts.fetch ?? globalThis.fetch`, `baseUrl` mặc định `https://api.anthropic.com`). Hàm chỉ gửi một request, không retry ở M1.
- [ ] **Step 5:** Chạy lại test và `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(providers): add hand-written messages api types and fetch client`.

### Task 4: Ba tool `read_file`, `list_files`, `edit_file`

**Files:**

- Create: `packages/core/src/tools/{types.ts,paths.ts,read-file.ts,list-files.ts,edit-file.ts,registry.ts}`
- Create: `docs/learn/tool-design.md`; Modify: `docs/learn/INDEX.md`
- Test: `packages/core/test/tools/{paths,read-file,list-files,edit-file,registry}.test.ts`

**Interfaces:**

- Consumes: `ToolDefinition` từ `@htcode/providers`.
- Produces:
  - `interface ToolContext { cwd: string; readFiles: Set<string> }` (đường dẫn tuyệt đối đã đọc)
  - `interface ToolOutcome { content: string; isError: boolean }`
  - `interface Tool { definition: ToolDefinition; execute(input: unknown, ctx: ToolContext): Promise<ToolOutcome> }`
  - `resolveInsideCwd(cwd: string, p: string): string | null` (trả đường dẫn thật đã `realpath`, hoặc `null` nếu ra ngoài `cwd`)
  - `readFileTool`, `listFilesTool`, `editFileTool: Tool`; `createToolRegistry(tools: Tool[]): { definitions: ToolDefinition[]; get(name: string): Tool | undefined }`; `defaultTools(): Tool[]`
- Tool chạy tuần tự ở M1; input được kiểm thủ công theo schema (không thêm thư viện validate).

- [ ] **Step 1:** Tạo `docs/learn/tool-design.md` (đặt tên, mô tả, `input_schema` để model gọi đúng; vì sao edit dùng thay chuỗi chính xác thay vì diff; read-before-edit). Nguồn: https://www.anthropic.com/engineering/building-effective-agents và https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool. Cập nhật `INDEX.md`, hỏi câu kiểm tra.
- [ ] **Step 2: Viết test** (mỗi test dùng thư mục tạm):
  - `paths`: `resolveInsideCwd(cwd, "a.txt")` trả đường dẫn trong `cwd`; `"../x"`, `"/etc/passwd"` và symlink trỏ ra ngoài trả `null`.
  - `read_file` (input `{path: string, offset?: number, limit?: number}`, `offset` tính từ dòng 1): trả nội dung có số dòng dạng `"     1\talpha"`; `offset: 2, limit: 1` chỉ trả dòng 2; file 2500 dòng không truyền `limit` trả 2000 dòng kèm ghi chú còn tiếp; dòng dài 3000 ký tự bị cắt còn 2000 ký tự; file có byte `0x00` trả `isError: true`; file không tồn tại trả `isError: true`; đọc xong thì `ctx.readFiles` chứa đường dẫn tuyệt đối.
  - `list_files` (input `{path?: string}`, mặc định `"."`): liệt kê không đệ quy, thư mục có hậu tố `/`, sắp xếp theo tên, bỏ `.git` và `node_modules`.
  - `edit_file` (input `{path: string, old_string: string, new_string: string}`): chưa `read_file` trước thì `isError: true`, file không đổi; `old_string` không có trong file thì `isError: true`; `old_string` xuất hiện 2 lần thì `isError: true` kèm số lần khớp (kéo kiểm tra khớp duy nhất từ M2 lên vì rẻ và tránh ghi sai); khớp đúng 1 lần thì file được thay và trả `isError: false`.
  - Input sai schema (thiếu `path`, `old_string` là số) ở cả 3 tool trả `isError: true` với thông báo nêu trường sai, không ném exception.
  - `registry`: `definitions` có đúng 3 tool theo thứ tự `read_file`, `list_files`, `edit_file`; `get("nope")` trả `undefined`.
- [ ] **Step 3:** Chạy `pnpm vitest run packages/core/test/tools`. Expected: FAIL.
- [ ] **Step 4:** Viết các file tool. Mô tả tool viết bằng tiếng Anh, ngắn, nói rõ: đường dẫn tương đối với thư mục dự án, `edit_file` cần đọc file trước và `old_string` phải khớp duy nhất.
- [ ] **Step 5:** Chạy lại test và `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(core): add read_file, list_files and edit_file tools`.

### Task 5: Vòng lặp agent

**Files:**

- Create: `packages/core/src/agent/loop.ts`, `packages/core/src/agent/system-prompt.ts`; Modify: `packages/core/src/index.ts`
- Create: `docs/learn/agent-loop.md`, `docs/learn/thinking-blocks.md`; Modify: `docs/learn/INDEX.md`
- Test: `packages/core/test/agent/loop.test.ts`

**Interfaces:**

- Consumes: `createMessage`, `MessagesRequest`, `MessagesResponse`, `MessageParam`, `Usage` từ `@htcode/providers`; `Tool`, `ToolContext`, `createToolRegistry` từ Task 4.
- Produces:
  - `type CreateMessageFn = (req: MessagesRequest) => Promise<MessagesResponse>`
  - `type AgentEvent = {type:"assistant_text"; text:string} | {type:"tool_call"; id:string; name:string; input:unknown} | {type:"tool_result"; id:string; content:string; isError:boolean} | {type:"turn_usage"; turn:number; usage:Usage}`
  - `type StopReason = "end_turn" | "max_turns" | "max_tokens" | "refusal" | "other"`
  - `interface AgentResult { stopReason: StopReason; rawStopReason: string; messages: MessageParam[]; finalText: string; totalUsage: {input_tokens:number; output_tokens:number}; turns: number }`
  - `runAgent(opts: { createMessage: CreateMessageFn; tools: Tool[]; cwd: string; prompt: string; model: string; maxTokens: number; effort: "low"|"medium"|"high"|"xhigh"|"max"; maxTurns: number; onEvent?: (e: AgentEvent) => void }): Promise<AgentResult>`
  - `buildSystemPrompt(cwd: string): string` (nói vai trò coding agent, thư mục dự án, dùng tool thay vì đoán, đọc trước khi sửa, trả lời ngắn khi xong)

- [ ] **Step 1:** Tạo `docs/learn/agent-loop.md` (vòng lặp gửi -> `tool_use` -> chạy -> `tool_result` -> lặp; điều kiện dừng theo `stop_reason`; giới hạn lượt) và `docs/learn/thinking-blocks.md` (vì sao phải gửi lại block `thinking` nguyên vẹn; adaptive thinking và `effort`). Nguồn: https://code.claude.com/docs/en/agent-sdk/agent-loop, https://platform.claude.com/docs/en/build-with-claude/extended-thinking. Cập nhật `INDEX.md`, hỏi câu kiểm tra.
- [ ] **Step 2: Viết test** với `createMessage` giả trả kịch bản response:
  - Kịch bản 1 lượt `end_turn` chỉ có text: `stopReason === "end_turn"`, `turns === 1`, `finalText` bằng text đó, phát 1 event `assistant_text`.
  - Kịch bản 2 lượt: lượt 1 có `thinking` (kèm `signature`) + `text` + 2 `tool_use` (`read_file`, `list_files`), `stop_reason: "tool_use"`; lượt 2 `end_turn`. Kiểm: request thứ 2 có message assistant với `content` **bằng đúng** mảng content của response 1 (deep equal, giữ block `thinking`); ngay sau đó là **một** user message chứa đúng 2 `tool_result` theo thứ tự `tool_use`, `tool_use_id` khớp.
  - Mọi request có `model`, `max_tokens`, `output_config.effort`, `system`, `tools` (3 định nghĩa) và không có `temperature`.
  - `tool_use` tên không tồn tại -> `tool_result` `is_error: true` nội dung chứa `"Unknown tool"`, vòng lặp chạy tiếp tới `end_turn`.
  - Tool ném exception -> `tool_result` `is_error: true` chứa thông điệp lỗi, vòng lặp chạy tiếp.
  - `stop_reason: "max_tokens"` có `tool_use` trong content -> dừng với `stopReason === "max_tokens"`, **không** gọi `execute` của tool nào.
  - `stop_reason: "refusal"` -> `stopReason === "refusal"`.
  - Model luôn trả `tool_use` -> dừng ở `maxTurns: 3` với `stopReason === "max_turns"`, đã gọi `createMessage` đúng 3 lần, lịch sử cuối vẫn thỏa bất biến "mọi `tool_use` có `tool_result`".
  - `totalUsage` bằng tổng `usage` các lượt; mỗi lượt phát một `turn_usage`.
- [ ] **Step 3:** Chạy `pnpm vitest run packages/core/test/agent`. Expected: FAIL.
- [ ] **Step 4:** Viết `runAgent` và `buildSystemPrompt`. Ánh xạ `stop_reason`: `end_turn`/`stop_sequence` -> `"end_turn"`, `tool_use` -> lặp tiếp, `max_tokens` -> `"max_tokens"`, `refusal` -> `"refusal"`, còn lại -> `"other"` (giữ giá trị gốc ở `rawStopReason`).
- [ ] **Step 5:** Chạy lại test và `pnpm typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(core): add agent loop with tool execution and stop handling`.

### Task 6: CLI `htcode` + chế độ debug JSON

**Files:**

- Create: `packages/core/src/cli/{args.ts,print.ts,main.ts}`
- Test: `packages/core/test/cli/args.test.ts`, `packages/core/test/cli/print.test.ts`

**Interfaces:**

- Consumes: `runAgent`, `buildSystemPrompt`, `defaultTools` (Task 4, 5); `createMessage`, `AnthropicHttpError` (Task 3).
- Produces:
  - `parseArgs(argv: string[]): { prompt: string; cwd: string; model: string; effort: "low"|"medium"|"high"|"xhigh"|"max"; maxTurns: number; debug: boolean } | { error: string }`. Cờ: `--cwd <dir>` (mặc định `process.cwd()`), `--model <id>` (mặc định `claude-haiku-5-5`), `--effort <level>` (mặc định `low`), `--max-turns <n>` (mặc định `25`), `--debug`. Prompt là phần còn lại nối bằng dấu cách.
  - `formatEvent(e: AgentEvent): string` (một dòng cho mỗi event; input tool rút gọn tối đa 120 ký tự)
  - `formatError(e: unknown): string`: `AnthropicHttpError` thành `API error <status> (<errorType>): <message>`; lỗi khác thành `Error: <message>`; không bao giờ chứa stack trace
  - `main.ts`: nạp `.env` ở thư mục gốc repo nếu có (`process.loadEnvFile`), thiếu `ANTHROPIC_API_KEY` thì in hướng dẫn và exit 1; `--debug` thì bọc `createMessage` để ghi mỗi cặp request/response vào `.htcode/debug/<ISO-time>-turn<N>.json`; cuối cùng in lý do dừng, số lượt, tổng token vào/ra.

- [ ] **Step 1: Viết test** `args.test.ts`: `parseArgs(["fix","the","test"])` cho `prompt === "fix the test"`, `model === "claude-haiku-5-5"`, `effort === "low"`, `maxTurns === 25`, `debug === false`; `parseArgs(["--max-turns","5","--debug","x"])` cho `maxTurns === 5`, `debug === true`; `parseArgs([])` trả `{error}`; `parseArgs(["--effort","huge","x"])` trả `{error}`; `parseArgs(["--max-turns","0","x"])` trả `{error}`. Thêm `print.test.ts`: `formatError(new AnthropicHttpError(429, "rate_limit_error", "slow down"))` bằng `"API error 429 (rate_limit_error): slow down"`; `formatError(new Error("boom"))` bằng `"Error: boom"`; kết quả không chứa `"    at "`.
- [ ] **Step 2:** Chạy test. Expected: FAIL.
- [ ] **Step 3:** Viết `args.ts`, `print.ts`, `main.ts`. Mọi lỗi được bắt ở `main`, in bằng `formatError`, exit 1.
- [ ] **Step 4:** Chạy test và `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5:** Chạy thử không có key: `env -u ANTHROPIC_API_KEY pnpm htcode "hi"`. Expected: dòng hướng dẫn đặt `ANTHROPIC_API_KEY`, exit code 1.
- [ ] **Step 6: Commit** `feat(core): add htcode cli with debug request logging`.

### Task 7: Tiêu chí xong M1 trên repo mẫu

**Files:**

- Create: `fixtures/m1-sample/{package.json,src/sum.js,test/sum.test.js,README.md}`
- Modify: `docs/learn/INDEX.md` (nếu phát sinh concept), `CLAUDE.md` (mốc hiện tại -> M2 khi xong)

**Interfaces:**

- Consumes: CLI từ Task 6.

- [ ] **Step 1:** Tạo repo mẫu không phụ thuộc gì: `src/sum.js` export `sum(a, b)` với lỗi cố ý (`return a - b`); `test/sum.test.js` dùng `node:test` + `node:assert` kiểm `sum(2, 3) === 5`; script `"test": "node --test"`. README ghi cách khôi phục lỗi (`git checkout fixtures/m1-sample`).
- [ ] **Step 2:** Chạy `cd fixtures/m1-sample && npm test`. Expected: FAIL (`2 - 3 !== 5`).
- [ ] **Step 3:** Tác giả đặt `ANTHROPIC_API_KEY` trong `.env` (key của workspace htcode). Chạy `pnpm htcode --cwd fixtures/m1-sample --debug "The test in test/sum.test.js fails. Find the bug in src and fix it."`. Expected: agent gọi `list_files`/`read_file` rồi `edit_file`, dừng với `end_turn`, in tổng token.
- [ ] **Step 4:** Chạy `cd fixtures/m1-sample && npm test`. Expected: PASS. Mở 1 file trong `.htcode/debug/` để xem request/response thật (dùng cho câu hỏi tự kiểm tra).
- [ ] **Step 5:** Khôi phục lỗi trong repo mẫu (`git checkout fixtures/m1-sample`) để dùng lại. Cập nhật `CLAUDE.md`: mốc hiện tại M2. Dispatch agent `reviewer` trên toàn bộ thay đổi M1, sửa các vấn đề mức cao (tính vào giới hạn 3 lần).
- [ ] **Step 6: Commit** `test: add m1 sample repo and mark m1 done`.
