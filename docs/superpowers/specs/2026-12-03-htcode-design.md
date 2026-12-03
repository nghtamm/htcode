# htcode - Thiết kế

|              |                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------- |
| Ngày         | 2026-12-03                                                                                         |
| Trạng thái   | Đã duyệt (2026-12-03)                                                                              |
| Tác giả      | CeleX (quyết định), Claude (soạn)                                                                  |
| Tài liệu nền | `RabilooDev/repo/reports/Tính năng coding agent 2026.md` (report nghiên cứu 18 coding agent, 2026) |

## 1. Ý định và lý do

htcode là một **app desktop dựng lại phần lõi của Claude Code** (coding agent có giao diện, tương tự tab Code của Claude Desktop hay Codex app), làm một mình, **với mục đích học**.

Lý do: tác giả đã thành thạo phía _cấu hình_ coding agent (harness: CLAUDE.md, rules, agents, skills, hooks, kiểm soát chất lượng) qua các codebase `base` và `postef_system`, nhưng chưa từng _xây_ runtime của một agent. Mọi ràng buộc trong các harness đó hiện dựa vào việc model tự giác tuân theo, và chưa được đo lường. htcode để hiểu từ bên trong: function calling, vòng lặp agent, tool, hook, MCP, quyền, cache, quản lý context, và sau cùng là hỗ trợ nhiều provider.

htcode **không** nhằm thay Claude Code trong công việc hằng ngày. Agent tự viết dự kiến sẽ kém Claude Code. Đó là chấp nhận được.

## 2. Mục tiêu, phi mục tiêu, anti-goal

**Mục tiêu**

- Tự viết lõi agent (vòng lặp, tool, quyền, hook, cache, nén context, subagent, MCP client) trên Messages API của Anthropic.
- App desktop dùng được trọn một tác vụ code thật mà không cần mở terminal.
- Có sổ tay học tập: mỗi concept AI mới đều có tài liệu đi kèm, nối với dòng code tương ứng.
- Kiến trúc mở cho nhiều provider: nhiều model (Claude, sau đó GPT, Gemini, model local) chạy trên agent tự viết, và giai đoạn cuối là cắm được agent có sẵn (Claude Code, Codex) qua adapter.

**Phi mục tiêu (không làm trong bản học tập, mở lại sau M7 chỉ khi quyết định rõ ràng)**

- Auto-mode classifier.
- Tự viết sandbox của OS (được dùng `sandbox-runtime` có sẵn, xem 4.7).
- Cloud session, remote control, mobile.
- Plugin marketplace.
- ToolSearch (nạp tool trễ).
- LSP.
- Computer use, iOS simulator.
- Embeddings / vector index cho codebase. Dùng grep + đọc file.
- Snapshot toàn repo mỗi tin nhắn. Chỉ snapshot file mà Edit/Write chạm tới.
- Đủ khoảng 35 loại hook. Chỉ làm `PreToolUse`, `PostToolUse`, `Stop`.
- Chế độ quyền `auto` và `dontAsk`.
- Đa provider model trước khi xong lõi với Claude.

**Anti-goal (thất bại dù chạy được)**

- Claude Code viết hết mà tác giả không hiểu phần lõi. Đo bằng: sổ tay `docs/learn/` thiếu concept, hoặc tác giả không trả lời được câu hỏi tự kiểm tra.
- Dùng vòng lặp có sẵn của SDK (Anthropic Tool Runner, Vercel AI SDK `maxSteps`/`stopWhen`) thay vì tự viết.
- Đốt hết credit vì không có cache hoặc trần chi phí.
- Các lỗi người dùng ghét nhất ở agent thương mại: chi phí mù mờ, đổi model ngầm, ghi file không review và không hoàn tác được, nén context mà không cho biết đã bỏ gì, tiến trình nền chạy mãi, secret lộ qua argv/env của tiến trình con.

## 3. Ràng buộc

- **Một người làm**, bán thời gian (khoảng 10 giờ/tuần). Ước lượng tổng: 3 đến 5 tháng tới hết M7 (ước lượng thô).
- **Cách làm việc**: Claude Code viết code, tác giả đọc lại. Mỗi concept AI mới phải có tài liệu học (mục 6).
- **Ngân sách**: app chạy thử bằng 100 USD/tháng API credit của gói Claude Max (không cộng dồn, hết hạn cuối kỳ). Claude Code dùng để phát triển tính vào gói Max, tách riêng. Credit không dùng được cho Claude Code.
- **Đa nền tảng**: hướng tới macOS, Windows, Linux. M1-M7 đạt tiêu chí "xong" trên macOS (thêm Linux nếu tiện). Code giữ sạch về đường dẫn, xuống dòng và tiến trình để chạy được trên Windows, nhưng kiểm tra kỹ Windows sau M7. Trên Windows, tool `bash` chạy bằng **Git Bash** (cùng cú pháp bash, chỉ cần một bộ tách lệnh), không có sandbox, chỉ duyệt từng lệnh.
- **Repo chỉ local**, chưa đưa lên GitHub. Vị trí: `~/Documents/dev/htcode`.
- Không dùng chữ "Claude" trong tên sản phẩm (thương hiệu của Anthropic).

## 4. Các hướng đã cân nhắc và quyết định

### 4.1 Hướng tổng thể

| Hướng                    | Mô tả                                                                                | Đánh giá                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| A. Tự viết agent (chọn)  | Lõi agent tự viết, gọi model qua API                                                 | Học được gần như toàn bộ phần AI                                             |
| B. Bọc agent có sẵn      | UI điều khiển Claude Code/Codex qua Agent SDK, app-server, ACP (kiểu T3 Code)        | Nhanh có sản phẩm tốt, nhưng phần AI là hộp đen. Học được khoảng một phần ba |
| A + chỗ cắm cho B (chọn) | Làm A, thiết kế sẵn interface `AgentAdapter` để giai đoạn cuối cắm thêm agent có sẵn | Đúng mục tiêu học, giữ đường tới mục tiêu cuối "nhiều provider"              |

Lý do: mục tiêu là học, nên chọn A. Nhóm sản phẩm desktop hiện nay đa số đi B vì họ làm sản phẩm để bán, còn các agent mã nguồn mở (pi, OpenCode, Cline, Crush, Goose) đi A và là tài liệu học tốt nhất. Zed và OpenHands đang làm cả hai.

### 4.2 Ngôn ngữ lõi: **TypeScript**

Đã cân nhắc Go, Rust, Python, Dart. TypeScript: một ngôn ngữ cho cả lõi và UI, SDK chính thức của Anthropic và MCP tốt nhất, nhiều code mẫu nhất (pi, OpenCode, Gemini CLI), gần JS/Dart tác giả đã biết. Rust bị loại cho giai đoạn này (không có SDK Anthropic chính thức, học song song chậm cả hai). Muốn học Rust thì viết lại một phần lõi sau M7 như bài tập riêng.

### 4.3 UI desktop: **Electron + React**

Đã cân nhắc Flutter desktop, Tauri + React, Tauri + Dioxus/Leptos, GUI native Rust. Electron + React: cùng TS với lõi, có xterm.js và thư viện diff/editor, là con đường OpenCode, Goose, OpenHands, T3 Code đều đi. Tauri bị loại vì UI vẫn phải là React, và OpenCode đã bỏ Tauri vì webview và sidecar.

### 4.4 Lớp gọi model: **Anthropic SDK (`@anthropic-ai/sdk`) + interface `ModelProvider` tự viết**

Đã cân nhắc Vercel AI SDK. Anthropic SDK cho thấy đúng cấu trúc API của Claude, kiểm soát cache trực tiếp, có tính năng mới sớm nhất. Vercel AI SDK có thể cắm vào sau làm một implementation của `ModelProvider` ở giai đoạn đa provider, chỉ dùng phần gọi model.

### 4.5 Gọi API ở M1: **`fetch` thuần, đổi sang SDK ở M2**

Hàm gọi API (khoảng 30-50 dòng) tự viết ở M1 để thấy JSON thật. Vòng lặp và tool của M1 giữ nguyên ở M2.

### 4.6 Runtime và repo

- **Node + pnpm**. Electron chạy Node nên lõi dùng chung runtime.
- **Monorepo** pnpm workspaces (mục 5.1).
- **Lưu phiên bằng file JSONL**, mỗi phiên một file, ghi nối đuôi.
  - _Quyết định của Claude:_ phiên **resume được** sau khi tắt app, nên file lưu đủ lịch sử message đã gửi API (đúng dạng `messages`), không chỉ event hiển thị.
  - Cùng một file phiên dùng làm fixture ở **2 tầng**: response của model (để `ReplayProvider` phát lại vòng lặp mà không gọi API) và event JSONL Thread/Turn/Item (để phát lại UI). Cần chốt định dạng này ở M3/M4.

### 4.7 Sandbox

Được dùng `sandbox-runtime` mã nguồn mở của Anthropic (không tự viết) để cách ly lệnh bash trên macOS và Linux. Cần xác minh khả năng hỗ trợ trước khi làm (xem mục 10). Trên Windows không có sandbox, chỉ duyệt từng lệnh.

_Quyết định của Claude:_ sandbox **tắt mặc định**, người dùng tự bật. Khi bật, lệnh vẫn đi qua luật quyền và việc hỏi quyền như bình thường. Sandbox chỉ là lớp bảo vệ thêm, không tự động cho phép lệnh (khác Claude Code). Tiêu chí M5 về tách lệnh ghép vì vậy giữ nguyên nghĩa.

### 4.7b Định dạng cấu hình: **tương thích Claude Code**

htcode đọc một **tập con** các định dạng của Claude Code, lấy tài liệu chính thức của Claude Code làm đặc tả:

- File hướng dẫn: `CLAUDE.md` và `AGENTS.md`.
- Luật quyền trong `.claude/settings.json` (và `settings.local.json`) theo cú pháp kiểu `Bash(npm test *)`, `Read(...)`, `Edit(...)`, thứ tự deny, ask, allow.
- Hook: nhận JSON qua stdin, exit code 2 là chặn, chỉ 3 sự kiện `PreToolUse`, `PostToolUse`, `Stop`.
- MCP: `.mcp.json`.
- Subagent: file markdown có frontmatter (`name`, `description`, `tools`, `model`) trong `.claude/agents/`.

Lợi ích: harness có sẵn trong `base`/`postef_system` dùng làm dữ liệu test thật, và so hành vi trực tiếp được với Claude Code. Phần nào của định dạng chưa hỗ trợ thì bỏ qua và báo một dòng cảnh báo, không lỗi.

### 4.8 Model

- **Haiku 5.5** cho mọi việc trong giai đoạn đầu để tiết kiệm credit.
- Khi lõi ổn định: thêm **bộ chọn model và mức effort** trong app (Haiku/Sonnet/Opus, low đến max), hiển thị giá theo model.

### 4.9 Các quyết định khác

- **Harness**: gọn, chỉ cho Claude Code (mục 7).
- **Sổ tay học tập**: tiếng Việt, giữ thuật ngữ và keyword tiếng Anh.
- **Kiểm thử**: unit test cho phần dễ sai của lõi + fixture phát lại. Bộ task đánh giá chất lượng agent để sau M7.
- **Commit**: Claude tự commit và tự chọn message theo Conventional Commits. Message có thể có phần thân: dòng trống rồi các ý bắt đầu bằng `- `. Tác giả chỉ CeleX, **không có dòng `Co-Authored-By`** (ép bằng hook, mục 7).
- **UI**: dùng **Tailwind CSS**. Phong cách giao diện **giống Cline**: gọn, tối giản, theo theme kiểu editor (sáng/tối); header của phiên có token, chi phí và thanh context; các bước tool hiển thị thành dòng thu gọn, mở ra được; nút Approve/Reject ở cuối khung chat; ô nhập ở dưới cùng. Chỉ lấy cảm hứng phong cách, không dùng tên, logo hay asset của Cline.

## 5. Kiến trúc

### 5.1 Cấu trúc monorepo

```
htcode/
├── packages/
│   ├── protocol/     # định nghĩa event JSONL dùng chung giữa lõi và UI (types + schema)
│   ├── providers/    # interface ModelProvider + AnthropicProvider
│   └── core/         # vòng lặp agent, tool, quyền, hook, context, phiên; có CLI headless
├── apps/
│   └── desktop/      # Electron + React, chạy lõi như tiến trình con
└── docs/
    ├── learn/        # sổ tay học tập
    └── superpowers/specs/
```

### 5.1b Nguyên tắc cấu trúc thư mục

- Cấu trúc phải theo chuẩn, đối chiếu với các project mã nguồn mở cùng loại trước khi chốt: pi (`packages/ai`, `agent`, `coding-agent`, `mcp`, `tui`), OpenCode (monorepo `packages/*`), T3 Code (`apps/*` + `packages/contracts`), Crush (`internal/agent`, `permission`, `session`, `hooks`...).
- Mỗi package có ranh giới rõ, một điểm export, không import vòng. UI chỉ phụ thuộc `protocol`, không phụ thuộc `core`.
- Mỗi khi một mốc cần thêm thư mục hoặc package mới, đề xuất cấu trúc (kèm project tham khảo) trước khi tạo. Tác giả review cấu trúc liên tục trong quá trình làm.

### 5.2 Ranh giới lõi / UI

- Lõi là tiến trình headless, nói chuyện qua **JSONL trên stdio** (mô hình của Codex App Server). UI Electron spawn lõi làm tiến trình con.
- Mô hình dữ liệu: **Thread** (một cuộc hội thoại) gồm nhiều **Turn** (một lượt user + mọi bước agent tới khi dừng), mỗi Turn gồm nhiều **Item** (text, tool call, tool result, approval request, diff...). Mỗi item có vòng đời `started`, delta, `completed`.
- Lõi chạy được không cần UI: một script bên ngoài điều khiển được agent qua JSONL. Đây là tiêu chí xong của M3.

### 5.3 Hai interface mở rộng

- `ModelProvider`: `stream(messages, tools, options)` trả luồng sự kiện chung (text, tool_call, usage, stop) + `capabilities` (có cache không, kiểu tool sửa file phù hợp, giá token). Giai đoạn đầu chỉ có `AnthropicProvider`.
- `AgentAdapter`: start session, send turn, stream events, answer approval, interrupt, capabilities. Giai đoạn đầu chỉ có adapter cho agent tự viết. Giai đoạn cuối thêm adapter Claude Code (Agent SDK), Codex (app-server), agent khác (ACP). Ý tưởng mượn từ T3 Code.

### 5.4 Tool

- `read_file` (offset/limit, số dòng), `edit_file` (thay chuỗi chính xác, phải khớp duy nhất, bắt buộc đã đọc file trước), `write_file`, `list_files`/glob, `grep`, `bash` (timeout mặc định 2 phút, tối đa 10 phút; output dài hơn khoảng 30.000 ký tự thì ghi ra file, trả phần xem trước + đường dẫn).
- Tool chỉ đọc chạy song song, tool ghi chạy tuần tự. Mọi `tool_use` đều phải có `tool_result`, kể cả khi lỗi hay bị từ chối (`is_error`).

### 5.5 Quyền

- Chế độ: manual (hỏi từng bước), acceptEdits, plan, bypass.
- _Quyết định của Claude:_ **plan mode** = chỉ cho dùng tool đọc (`read_file`, `list_files`, `grep`, và `bash` chỉ khi khớp luật allow chỉ đọc). Agent viết kế hoạch thành văn bản, kế hoạch được lưu vào phiên và chính nó là "plan" được inject lại sau khi nén context (5.6). Người dùng thoát plan mode bằng cách đổi chế độ. Không thêm tool plan/todo, vì định nghĩa tool phải cố định từ đầu phiên để giữ cache.
- Luật allow/ask/deny, đánh giá deny trước. Lệnh ghép (`&&`, `|`, `;`) tách ra, mọi phần đều phải được phép.
- Luôn chặn: `rm` nhắm vào thư mục gốc, home hoặc cwd; ghi vào `.git` và file rc của shell.

### 5.6 Context và chi phí

- Prefix ổn định có cache: tools, rồi system, rồi `AGENTS.md`/`CLAUDE.md`, rồi messages. Dữ liệu động ở cuối. Không đổi định nghĩa tool giữa phiên.
- Đồng hồ chi phí theo từng lượt và tổng phiên, tên model trên mỗi lượt, trần USD mỗi phiên.
- Nén context: trước tiên xóa tool result cũ; khi vẫn quá ngưỡng thì tóm tắt và đọc lại tối đa 5 file vừa chạm, inject lại file hướng dẫn và plan. UI hiện những gì đã bị nén.

## 6. Quy trình vừa làm vừa học

- Claude Code viết code. Khi code chạm tới một **concept AI/agent** chưa có trong `docs/learn/INDEX.md`, Claude Code phải tạo file concept **trước khi** viết code đó.
- Không áp dụng cho UI và boilerplate (cấu hình Electron, Vite, CSS...).
- Khung mỗi file `docs/learn/<concept>.md`:
  - Keyword để tìm (tiếng Anh)
  - Giải thích ngắn (5-10 dòng, tiếng Việt)
  - Trong code của mình: đường dẫn + dòng
  - Tài liệu gốc: ưu tiên tài liệu chính thức
  - 2-3 câu hỏi tự kiểm tra
  - Ngày học / mốc
- Sau mỗi concept, Claude Code hỏi lại tác giả 2-3 câu ngắn trước khi đi tiếp.
- `INDEX.md` liệt kê concept theo thứ tự đã học, kèm mốc.
- Giữ mỗi file ngắn. Muốn sâu hơn thì theo link gốc.

## 7. Harness của repo htcode

Gọn, chỉ cho Claude Code:

- `CLAUDE.md` ngắn: mục tiêu, kiến trúc, mốc hiện tại, lệnh thường dùng.
- Rules:
  - Sổ tay học tập (mục 6).
  - Không dùng Tool Runner của Anthropic SDK hay vòng lặp có sẵn của bất kỳ SDK nào.
  - Không thêm tính năng ngoài mốc hiện tại; danh sách phi mục tiêu (mục 2).
  - **Giới hạn 3 lần**: khi implement và test một tính năng, hoặc sửa bug rồi test lại, chỉ lặp test-sửa tối đa 3 lần. Nếu lần thứ 3 vẫn gặp lại đúng vấn đề đó, dừng lại, nghi ngờ cách tiếp cận hiện tại, ghi lại các hướng đã thử và tìm hướng khác thay vì sửa tiếp theo cùng cách.
  - Commit: Claude tự commit, tự chọn message Conventional Commits (có thể kèm thân `- ...`), không có dòng `Co-Authored-By`.
  - Không dùng em dash / en dash trong tài liệu.
- Agent `reviewer` (chỉ đọc, chạy trước mỗi commit hoặc cuối mỗi bước): đọc `git diff`, kiểm hai việc:
  - **Tuân thủ rule** (những thứ hook không bắt được vì cần hiểu ngữ nghĩa): có làm vượt mốc hiện tại hay đụng danh sách phi mục tiêu không; concept AI mới đã có file trong `docs/learn/` và đúng khung chưa; lõi có unit test cho phần dễ sai chưa; vòng lặp có giữ bất biến "mọi `tool_use` có `tool_result`" không.
  - **Chất lượng code**: lỗi logic, xử lý lỗi, đặt tên, ranh giới package (UI không import thẳng `core`, chỉ qua `protocol`).
  - Trả danh sách vấn đề theo mức độ, không tự sửa.
- Skill `teach-concept`: định nghĩa khung file concept ở mục 6.
- **Hooks** (ép buộc chắc chắn, không phụ thuộc model tự giác):

  | Hook                 | Sự kiện                                            | Việc làm                                                                                                                                                                         |
  | -------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Chặn co-author       | `PreToolUse` cho `Bash`                            | Nếu lệnh là `git commit` và có `Co-Authored-By` thì chặn (exit 2) kèm lý do                                                                                                      |
  | Chặn vòng lặp có sẵn | `PreToolUse` cho `Edit`/`Write` trong `packages/`  | Nếu nội dung mới chứa `toolRunner`, `tool_runner`, `maxSteps`, `stopWhen` thì chặn                                                                                               |
  | Chặn secret          | `PreToolUse` cho `Edit`/`Write`/`Bash`             | Chặn ghi hoặc `git add` file `.env`; chặn nội dung giống API key (`sk-ant-...`)                                                                                                  |
  | Chặn em dash         | `PostToolUse` cho `Edit`/`Write` file `.md`        | Nếu có `—` hoặc `–` thì báo lại để sửa                                                                                                                                           |
  | Format + kiểm kiểu   | `PostToolUse` cho `Edit`/`Write` file `.ts`/`.tsx` | Chạy formatter và `tsc --noEmit` cho package liên quan, đưa lỗi lại cho Claude                                                                                                   |
  | Nhắc sổ tay học tập  | `Stop`                                             | Nếu trong lượt có file trong `packages/core` hoặc `packages/providers` bị sửa mà `docs/learn/` không đổi thì chặn dừng (exit 2), nhắc kiểm tra có concept mới cần tài liệu không |

  Giữ ở dạng rule (không chuyển thành hook được vì cần hiểu ngữ nghĩa): giới hạn 3 lần test-sửa, phạm vi mốc, danh sách phi mục tiêu. Hai thứ sau do `reviewer` kiểm.

- Mở rộng thêm khi thật sự cần.

## 8. Lộ trình

UI bắt đầu từ M4 và lớn song song với lõi. Mỗi mốc kết thúc bằng một tác vụ thật, không chỉ là tick checklist.

| Mốc | Lõi agent                                                                                                                                                                                   | UI desktop                                                | Tiêu chí xong                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| M1  | CLI: vòng lặp + `read_file`/`list_files`/`edit_file`, gọi API bằng `fetch` thuần                                                                                                            | -                                                         | Agent sửa được một test đang fail qua vài lượt                                                  |
| M2  | Chuyển sang Anthropic SDK; `bash`, `grep`/glob; edit kiểm tra khớp duy nhất; song song đọc / tuần tự ghi; lỗi trả `is_error`; giới hạn số lượt và USD; **đồng hồ chi phí + prompt caching** | -                                                         | Mọi `tool_use` có `tool_result`; `cache_read_input_tokens` chiếm phần lớn input từ lượt thứ hai |
| M3  | Giao thức JSONL (thread/turn/item, approval request), streaming                                                                                                                             | -                                                         | Một script ngoài điều khiển được agent không cần UI                                             |
| M4  | Ghi phiên thật làm fixture để phát lại                                                                                                                                                      | UI tối giản: luồng chat stream, thẻ tool, đồng hồ chi phí | Xem lại được một phiên thật trong app từ fixture, không tốn token                               |
| M5  | Xin quyền + luật allow/ask/deny, tách lệnh ghép, chặn đường dẫn nhạy cảm; tích hợp `sandbox-runtime` nơi hỗ trợ                                                                             | Thẻ xin quyền, nút chọn chế độ                            | `safe && rm -rf x` bị bắt ở lệnh con thứ hai                                                    |
| M6  | Nén context                                                                                                                                                                                 | Đồng hồ context, hiện phần đã nén                         | Phiên dài vượt ngưỡng vẫn chạy tiếp đúng                                                        |
| M7  | Snapshot file đã chạm + rewind; MCP client (SDK chính thức); subagent (tool Agent); hook `PreToolUse`/`PostToolUse`/`Stop`                                                                  | Pane diff, danh sách phiên, nút rewind                    | Rewind khôi phục đúng file; một MCP server stdio chạy được; hook exit 2 chặn được tool          |

**Sau M7** (thứ tự sẽ quyết định khi tới):

- Bộ chọn model + effort.
- Provider model thứ hai (tự viết bằng SDK `openai`, hoặc qua Vercel AI SDK).
- Adapter agent có sẵn (Claude Code qua Agent SDK làm đối chứng).
- Bộ task đánh giá chất lượng agent.
- Worktree cho mỗi phiên, auto-memory, rule theo path.

## 9. Kiểm thử

- Unit test cho:
  - Vòng lặp: mọi `tool_use` có `tool_result`, dừng đúng khi hết tool call, tôn trọng giới hạn lượt/USD.
  - Luật quyền: thứ tự deny/ask/allow, tách lệnh ghép, đường dẫn bị chặn.
  - `edit_file`: khớp duy nhất, không khớp, khớp nhiều lần, chưa đọc file.
- Fixture JSONL từ phiên thật để test UI và vòng lặp mà không gọi API.
- Giới hạn 3 lần test-sửa (mục 7) áp dụng cho mọi vòng implement/fix.

## 10. Rủi ro và câu hỏi mở

- **`sandbox-runtime`**: chưa xác minh phạm vi hỗ trợ trên macOS/Linux và cách tích hợp. Windows đã chốt là không sandbox.
- **Windows qua Git Bash**: yêu cầu người dùng cài Git for Windows; đường dẫn kiểu Windows và POSIX cần chuyển đổi khi truyền giữa tool và Git Bash. Kiểm tra kỹ sau M7.
- **Định dạng Claude Code có thể đổi**: htcode bám theo tài liệu tại thời điểm làm, chỉ một tập con.
- **Cách tính phí khi dùng Claude Code qua Agent SDK** (cho adapter giai đoạn cuối): chưa xác minh tính vào gói Max hay credit API, và điều khoản có cho phép hay không.
- **Haiku 5.5** có thể yếu ở task code thật, dễ nhầm giữa "agent dở" và "model dở". Khi đánh giá agent, thỉnh thoảng chạy lại cùng task bằng Sonnet để đối chiếu.
- **Ước lượng thời gian** là ước lượng thô, chưa dựa trên số đo.

## 11. Việc của người lập kế hoạch / thực hiện

Những điểm sau để người thực hiện tự quyết, không cần hỏi lại:

- Thư viện cụ thể cho UI ngoài Tailwind CSS (state management, component, thư viện diff, bundler cho Electron), miễn giữ phong cách giống Cline ở 4.9.
- Schema chi tiết của event JSONL, miễn tuân theo mô hình Thread/Turn/Item ở 5.2.
- Cấu trúc thư mục chi tiết bên trong từng package.
- Cách đóng gói và ký app cho từng OS.
- Test runner (gợi ý vitest) và công cụ chạy TS (gợi ý tsx).

## 12. Việc tác giả tự làm (không phải code)

- Nhận 100 USD credit: claude.ai, Settings, Billing, mục API credits, liên kết tổ chức Console.
- Tạo workspace riêng cho htcode trong Console, đặt giới hạn chi tiêu (gợi ý khoảng 80 USD/tháng), tạo API key trong workspace đó.
