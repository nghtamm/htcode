# Giao thức agent (JSONL qua stdio: thread/turn/item)

## Keyword để tìm

JSON-RPC 2.0, JSONL, stdio transport, thread, turn, item, request vs notification, requestApproval, app-server, LineSplitter, trust boundary

## Giải thích ngắn

Ví dụ: UI ghi một dòng `{"id":1,"method":"turn/start",...}` vào stdin của agent và đọc từng dòng JSON trên stdout. Không import code của core.

Ba loại message (mượn từ JSON-RPC 2.0):

- request: có `id` và `method`, cần trả lời.
- notification: có `method`, không có `id`, một chiều.
- response: có `id` và `result` hoặc `error`.

Ba khái niệm:

- thread: một cuộc hội thoại (lịch sử, cwd, model).
- turn: một câu người dùng và cả vòng lặp agent chạy xong. `turn/start` trả `turnId` ngay, tiến trình đến qua notification. Mỗi turn có đúng một `turn/completed`.
- item: một phần của turn (câu người dùng, đoạn trả lời, một lần gọi tool). Vòng đời: `item/started`, `item/delta`*, `item/completed`.

Duyệt tool là request từ server sang client (`item/requestApproval`): server cần câu trả lời mới đi tiếp. Mọi thứ không phải `accept` là từ chối.

Quy tắc của kênh stdio:

- stdout chỉ chứa dòng giao thức, log đi stderr.
- Mỗi message nằm trên một dòng, không chứa xuống dòng bên trong (MCP cũng vậy). JSON hợp lệ có thể chứa U+2028/U+2029, nhưng `readline` coi chúng là xuống dòng, nên `encodeMessage` escape chúng.

`parseClientMessage` là ranh giới tin cậy: không ném lỗi, chỉ trả object mới với field đã biết. Mã lỗi:

- -32700: không phải JSON.
- -32600: không phải message hợp lệ.
- -32601: method lạ.
- -32602: params sai.
- -32000: bị từ chối ở trạng thái hiện tại (ví dụ `turn/start` thứ hai khi một turn đang chạy).
- -32603: lỗi nội bộ của server.

## Trong code của mình

- `packages/protocol/src/types.ts:34`: các mã lỗi; `:51` `ClientRequests`, `:85` `ServerRequests`, `:90` `NotificationParams`.
- `packages/protocol/src/codec.ts:18`: `encodeMessage`; `:26` `LineSplitter` (chỉ cắt ở `\n`, bỏ `\r` cuối dòng); `:127` `parseClientMessage`.
- `packages/core/src/server/server.ts:86`: `createServer`; `:163` `runTurn` (đổi tên stop reason: `max_turns` của core thành `max_requests`); `:223` `approvalFor`; `:253` `answerApproval`; `:278` `handleLine` không bao giờ ném lỗi; `:302` `shutdown` dừng mọi turn khi client biến mất.
- `packages/core/src/server/translate.ts:16`: `createTranslator` đổi `AgentEvent` thành `item/*`; `:102` `close`.
- `packages/core/src/server/stdio.ts:12`: `runStdioServer`; `console-to-stderr.ts:3` chuyển `console.log` sang stderr.
- `examples/drive-agent.mjs:183`: `handle` phân loại dòng từ server.

## Chạy thử không cần UI

`examples/drive-agent.mjs` là client ngoài chỉ dùng thư viện Node. Mỗi câu lệnh là một `turn/start` trên cùng thread; `--yes` chấp nhận mọi duyệt, `--interrupt-after <ms>` gửi `turn/interrupt`. Chạy tốn tiền API thật:

```bash
node examples/drive-agent.mjs --cwd fixtures/m1-sample "Chạy npm test, sửa test hỏng, rồi chạy lại." "Bạn đã sửa file nào?"
```

## Tài liệu gốc

- https://www.jsonrpc.org/specification
- https://modelcontextprotocol.io

## Câu hỏi tự kiểm tra

1. Request khác notification thế nào? Vì sao duyệt tool là request?
2. Vì sao `encodeMessage` phải escape U+2028 và U+2029?
3. Vì sao `parseClientMessage` trả object mới?

## Ngày học / mốc

2026-12-21, M3
