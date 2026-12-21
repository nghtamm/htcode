# Giao thức agent (JSONL qua stdio: thread/turn/item)

## Keyword để tìm

JSON-RPC 2.0, JSONL, stdio transport, thread, turn, item, request vs notification, requestApproval, app-server, LineSplitter, trust boundary

## Giải thích ngắn

Để UI (Electron) nói chuyện với agent core mà không import thẳng code của core, hai bên trao đổi các message JSON, mỗi message một dòng (JSONL) qua stdin/stdout của một tiến trình con. Hình dạng message mượn từ JSON-RPC 2.0 (và từ app-server của Codex): có `id` + `method` là request cần trả lời; có `method` mà không có `id` là notification (một chiều, không ai trả lời); có `id` + `result`/`error` là response.
Ba khái niệm chính: thread là một cuộc hội thoại (giữ lịch sử, có cwd, model, ngân sách), turn là một lần người dùng gửi một câu và agent chạy xong vòng lặp, item là một phần tử trong turn (câu của người dùng, đoạn trả lời của model, một lần gọi tool). Mỗi item có vòng đời `item/started` -> `item/delta`* -> `item/completed`, và mỗi turn kết thúc bằng đúng một `turn/completed`. `turn/start` trả `turnId` ngay, còn tiến trình của turn đến dưới dạng notification.
Duyệt tool là một request đi từ server sang client (`item/requestApproval`), không phải notification: server cần câu trả lời mới đi tiếp, nên phải có `id` để ghép response, và client có thể trả lời muộn bao lâu cũng được. Server coi mọi thứ không phải `accept` là từ chối.
Vì sao JSONL qua stdio: không cần mở cổng mạng, không cần thư viện, tiến trình con chết thì kênh đóng theo, và mỗi dòng đọc/ghi độc lập. Quy tắc: stdout chỉ chứa dòng giao thức, log đi stderr. `JSON.stringify` có thể để lọt U+2028/U+2029 là ký tự xuống dòng với một số bộ đọc (`readline`), nên khi mã hóa phải escape chúng. So với MCP: transport stdio của MCP cũng là JSON-RPC, mỗi message một dòng, không chứa dòng trống; ở đây ta dùng cùng ý tưởng nhưng method riêng cho agent (không phải tool/resource).
`parseClientMessage` là ranh giới tin cậy: nhận bất kỳ dòng nào, không bao giờ ném lỗi, trả lỗi có mã (-32700 không phải JSON, -32600 không phải message hợp lệ, -32601 method lạ, -32602 params sai) và chỉ trả về một object mới chứa đúng các field đã biết, nên key lạ như `__proto__` không đi tiếp. `LineSplitter` ghép các chunk thành dòng: chỉ cắt ở `\n`, bỏ `\r` cuối dòng, giữ phần chưa hết dòng cho lần sau.

## Trong code của mình

- `packages/protocol/src/types.ts:49`: `ClientRequests` (method -> params và result), `:83` `ServerRequests` (`item/requestApproval`), `:88` `NotificationParams`.
- `packages/protocol/src/codec.ts:17`: `encodeMessage` (escape U+2028/U+2029); `:25` `LineSplitter` (chỉ cắt ở `\n`, bỏ `\r` cuối dòng).
- `packages/protocol/src/codec.ts:128`: `parseClientMessage`, ranh giới tin cậy: không ném lỗi, trả object mới chỉ có field đã biết; `:79` kiểm tra params của `thread/start`.
- `packages/core/src/server/server.ts:86`: `createServer` giữ các thread, mỗi thread một turn đang chạy; `:163` `runTurn` gọi `runAgent` và đổi kết quả thành `turn/completed` (bảng đổi stop reason ở `:61`, ví dụ `max_turns` thành `max_requests`); `:278` `handleLine` không bao giờ ném lỗi.
- `packages/core/src/server/server.ts:223`: `approvalFor` gửi `item/requestApproval` với id riêng (`approval_1`...) và chờ; `:253` `answerApproval` chỉ nhận `decision === "accept"`, mọi thứ khác (lỗi, kiểu lạ, id lạ) là từ chối hoặc bị bỏ qua; `:302` `shutdown` hủy mọi turn, chờ tối đa 2 giây.
- `packages/core/src/server/translate.ts:16`: `createTranslator` đổi `AgentEvent` thành `item/*` (`:58` khối text mở ở delta đầu, `:64` đóng ở `assistant_text`); `:102` `close` đóng mọi item còn mở khi turn lỗi hoặc bị ngắt.
- `packages/core/src/server/stdio.ts:12`: `runStdioServer` nối stdin/stdout với server; stdin kết thúc hoặc stdout lỗi (EPIPE) nghĩa là client đã đi (`:62`). `server/console-to-stderr.ts:3` chuyển `console.log` sang stderr.
- `examples/drive-agent.mjs:175`: `handle` phân loại dòng từ server (response, request `item/requestApproval`, notification); `:118` tự cắt dòng ở `\n`; `:246` đóng stdin (`stopServer`) để server tự thoát.

## Chạy thử không cần UI

`examples/drive-agent.mjs` là một client ngoài chỉ dùng thư viện có sẵn của Node: nó khởi động server làm tiến trình con, gửi `thread/start`, rồi mỗi câu lệnh là một `turn/start` trên cùng thread, in chữ ngay khi `item/delta` đến và hỏi `y/N` mỗi khi server gửi `item/requestApproval`. Đọc script này là cách ngắn nhất để thấy toàn bộ giao thức. Lệnh chạy (tốn tiền API thật, nên tự chạy khi cần):

```bash
node examples/drive-agent.mjs --cwd fixtures/m1-sample "Chạy npm test, sửa test hỏng, rồi chạy lại." "Bạn đã sửa file nào?"
```

Thêm `--yes` để chấp nhận mọi duyệt, `--interrupt-after 3000` để gửi `turn/interrupt` sau 3 giây kể từ lúc tool đầu tiên bắt đầu.

## Tài liệu gốc

- https://www.jsonrpc.org/specification
- https://modelcontextprotocol.io (mục Transports, stdio)
- https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md

## Câu hỏi tự kiểm tra

1. Khác nhau giữa request và notification là gì, và vì sao `item/requestApproval` phải là request?
2. Vì sao `encodeMessage` phải escape U+2028 và U+2029 dù JSON hợp lệ cho phép chúng?
3. Vì sao `parseClientMessage` trả về object mới thay vì trả lại object đã parse?

## Ngày học / mốc

2026-12-21, M3
