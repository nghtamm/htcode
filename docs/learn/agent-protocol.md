# Giao thức agent (JSONL qua stdio: thread/turn/item)

## Keyword để tìm

JSON-RPC 2.0, JSONL, stdio transport, thread, turn, item, request vs notification, requestApproval, app-server, LineSplitter, trust boundary

## Giải thích ngắn

### 1. Vì sao cần giao thức

Sau này htcode có UI. UI và agent là **hai tiến trình riêng**, nên không gọi hàm của nhau được. Chúng cần một cách nói chuyện chung, gọi là giao thức.

Cách làm đơn giản nhất: UI chạy agent như tiến trình con, rồi

- ghi vào **stdin** của agent để gửi,
- đọc từ **stdout** của agent để nhận.

Mỗi message là một object JSON nằm trên **một dòng**. Định dạng này tên là JSONL. UI không cần import code nào của core.

### 2. Một cuộc trò chuyện mẫu

`>` là UI gửi, `<` là agent gửi. Đã rút gọn: bỏ item chứa câu của người dùng và các dòng `usage/updated` báo chi phí.

```text
> {"id":1,"method":"thread/start","params":{"cwd":"/du-an"}}
< {"id":1,"result":{"threadId":"thread_1"}}
< {"method":"thread/started", ...}
> {"id":2,"method":"turn/start","params":{"threadId":"thread_1","text":"Chạy test"}}
< {"id":2,"result":{"turnId":"turn_1"}}
< {"method":"turn/started", ...}
< {"method":"item/started", ...}         bắt đầu một đoạn trả lời
< {"method":"item/delta", ...}           một mẩu chữ
< {"method":"item/completed", ...}       xong đoạn trả lời
< {"method":"item/started", ...}         gọi tool bash
< {"id":"approval_1","method":"item/requestApproval", ...}
> {"id":"approval_1","result":{"decision":"accept"}}
< {"method":"item/completed", ...}       tool chạy xong
< {"method":"turn/completed", ...}
```

### 3. Ba loại message

Mượn từ JSON-RPC 2.0. Phân biệt bằng cách nhìn `id` và `method`:

| Loại         | Có `id` | Có `method` | Nghĩa là                               |
| ------------ | ------- | ----------- | -------------------------------------- |
| Request      | Có      | Có          | "Làm việc này và trả lời tôi"          |
| Response     | Có      | Không       | Câu trả lời, có `result` hoặc `error`  |
| Notification | Không   | Có          | "Báo cho biết thôi", không cần trả lời |

`id` nối câu trả lời với câu hỏi, giống `tool_use_id`.

Request đi được **cả hai chiều**. Duyệt tool là request từ agent sang UI: agent phải có câu trả lời mới đi tiếp được. Nếu là notification thì UI không có `id` nào để trả lời. Mọi câu trả lời không phải `accept` đều là từ chối (xem `human-in-the-loop.md`).

### 4. Thread, turn, item

Ba khái niệm lồng nhau:

- **Thread**: một cuộc hội thoại, gồm lịch sử, thư mục làm việc và model.
- **Turn**: một câu của người dùng và mọi việc agent làm để trả lời câu đó.
- **Item**: một phần của turn: câu người dùng, một đoạn trả lời, hoặc một lần gọi tool.

Mỗi item đi qua `item/started`, có thể nhiều `item/delta`, rồi `item/completed`. Mỗi turn kết thúc bằng đúng một `turn/completed`.

`turn/start` trả lời **ngay** với `turnId`, không đợi agent làm xong, vì một turn có thể kéo dài nhiều phút. Tiến trình đến sau qua notification.

### 5. Hai quy tắc của kênh stdio

**stdout chỉ chứa dòng giao thức.** Một câu `console.log` lạc vào là UI parse hỏng. Vì vậy mọi log đi qua stderr.

**Một message không được chứa ký tự xuống dòng.** `JSON.stringify` đã đổi `\n` thành hai ký tự `\` và `n`. Nhưng còn hai ký tự hiếm, U+2028 và U+2029: JSON cho phép để nguyên, còn `readline` của Node lại coi là xuống dòng, và sẽ cắt message làm đôi. `encodeMessage` đổi chúng thành dạng mã để client nào cũng đọc đúng.

Bên nhận cũng phải cẩn thận: dữ liệu đến theo từng cục, một cục có thể dừng giữa dòng. `LineSplitter` giữ phần dở lại, đợi cục sau.

### 6. Không tin dữ liệu từ bên ngoài

`parseClientMessage` là **ranh giới tin cậy**: phía ngoài là dữ liệu bất kỳ, phía trong là dữ liệu đã kiểm tra. Nó có hai tính chất:

- Không bao giờ ném lỗi. Một dòng hỏng không được làm sập server.
- Trả về object **mới**, chỉ chứa các trường đã biết và đã kiểm tra. Nếu trả lại object gốc, trường lạ sẽ lọt vào trong mà không ai để ý. Ngoại lệ: với response, `result` được chuyển nguyên vào trong, và `answerApproval` kiểm tra nó sau.

Khi có lỗi, response chứa một mã:

| Mã     | Nghĩa là                                                                           |
| ------ | ---------------------------------------------------------------------------------- |
| -32700 | Không phải JSON                                                                    |
| -32600 | Là JSON, nhưng không phải message hợp lệ                                           |
| -32601 | Không có method này                                                                |
| -32602 | Tham số sai                                                                        |
| -32603 | Lỗi nội bộ của server                                                              |
| -32000 | Hợp lệ nhưng lúc này không làm được, ví dụ gửi `turn/start` khi một turn đang chạy |

### Tóm lại

- Mỗi dòng một message JSON, qua stdin và stdout.
- Request cần trả lời, notification thì không. Duyệt tool là request từ agent.
- Thread chứa turn, turn chứa item.

## Trong code của mình

Đi theo đường của một dòng, từ UI vào rồi ra:

1. `packages/core/src/server/stdio.ts:12`: `runStdioServer` đọc stdin. Dòng 54 đưa từng dòng cho server.
2. `packages/protocol/src/codec.ts:127`: `parseClientMessage` kiểm tra dòng đó. Dòng 26 là `LineSplitter`, chỉ cắt ở `\n` và bỏ `\r` cuối dòng.
3. `packages/core/src/server/server.ts:278`: `handleLine` chọn việc cần làm theo `method`, không bao giờ ném lỗi.
4. `packages/core/src/server/server.ts:163`: `runTurn` chạy vòng lặp agent. Lý do dừng `max_turns` của core được đổi tên thành `max_requests` (dòng 66), vì "turn" ở giao thức có nghĩa khác.
5. `packages/core/src/server/translate.ts:16`: `createTranslator` đổi sự kiện của vòng lặp thành `item/*`. Dòng 102, `close`, đóng các item còn mở.
6. `packages/protocol/src/codec.ts:18`: `encodeMessage` ghi message ra một dòng.

Duyệt tool và tắt server:

- `packages/core/src/server/server.ts:223`: `approvalFor` gửi câu hỏi. Dòng 253, `answerApproval`, nhận câu trả lời.
- `packages/core/src/server/server.ts:302`: `shutdown` dừng mọi turn khi UI biến mất.
- `packages/core/src/server/console-to-stderr.ts:3`: chuyển `console.log` sang stderr.

Các kiểu message nằm ở `packages/protocol/src/types.ts:34` (mã lỗi), dòng 51 (request từ UI), dòng 85 (request từ agent) và dòng 90 (notification).

## Chạy thử không cần UI

`examples/drive-agent.mjs` đóng vai UI, chỉ dùng thư viện có sẵn của Node. Hàm `handle` (dòng 183) phân loại message đúng như bảng ở phần 3. Mỗi câu lệnh là một `turn/start` trên cùng thread; `--yes` chấp nhận mọi lần duyệt, `--interrupt-after <ms>` gửi `turn/interrupt`. Chạy tốn tiền API thật:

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
