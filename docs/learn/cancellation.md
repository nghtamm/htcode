# Hủy một lượt đang chạy (AbortController)

## Keyword để tìm

AbortController, AbortSignal, cancellation, interrupt, APIUserAbortError, process group, SIGKILL, tool_use pairing, partial message, billed tokens

## Giải thích ngắn

### 1. Vấn đề

Agent đang làm dở thì bạn bấm dừng. Lúc đó có thể nó đang nhận chữ từ model, đang chạy `npm test`, hoặc đang chờ bạn duyệt một lệnh.

Phải làm được hai việc:

- Dừng **ngay**, không để lệnh nào chạy tiếp.
- Giữ lịch sử **hợp lệ**, vì bạn còn dùng tiếp thread này ở lượt sau.

### 2. `AbortController` và `AbortSignal`

Đây là công cụ có sẵn của JavaScript, gồm hai nửa:

- `AbortController`: cái nút. Ai giữ nó thì gọi được `abort()`.
- `AbortSignal`: cái đèn báo. Ai cũng xem được `signal.aborted`, hoặc đăng ký để được gọi khi đèn bật.

Signal chỉ **báo** "dừng đi", nó không tự dừng được gì. Mỗi bên phải tự dọn phần của mình:

| Ai nghe signal | Làm gì khi đèn bật                                      |
| -------------- | ------------------------------------------------------- |
| Provider       | SDK đóng kết nối HTTP và ném `APIUserAbortError`        |
| Vòng lặp       | Kiểm tra `signal.aborted` giữa các bước, không đi tiếp  |
| Tool `bash`    | Giết cả process group (xem `shell-tool.md`)             |
| Chỗ chờ duyệt  | Ngừng chờ, không chạy tool (xem `human-in-the-loop.md`) |

### 3. Một ví dụ: dừng giữa ba tool

Model gọi ba lệnh `bash`. Lệnh 1 đang chạy thì bạn bấm dừng. Lịch sử sau đó:

```text
user:       "Chạy test rồi build"
assistant:  tool_use 1, tool_use 2, tool_use 3
user:       tool_result 1: output đã có, "Command interrupted by the user."
            tool_result 2: "Not executed: interrupted by the user"
            tool_result 3: "Not executed: interrupted by the user"
user:       "[The user interrupted this turn.]"
```

Ba điều cần thấy ở đây:

- Lệnh 1 tự dừng, phần output đã có được giữ lại.
- Lệnh 2 và 3 không bao giờ chạy, nhưng vẫn có `tool_result` với `is_error`. Quy tắc mỗi `tool_use` có đúng một `tool_result` không có ngoại lệ, và mọi kết quả vẫn nằm trong một message, theo thứ tự `tool_use`.
- Dòng cuối là **marker**. Không có nó, lượt sau model có thể tưởng việc còn dở và tự làm tiếp thứ bạn vừa dừng.

### 4. Dừng khi model đang viết

Lúc này message `assistant` mới có một nửa. Nửa đó **không** được nối vào lịch sử, chỉ có marker được nối.

Marker không được nối trong hai trường hợp:

- Signal đã bật từ trước khi câu của người dùng vào lịch sử: chưa có gì xảy ra cả.
- Stream lỗi thật (mất mạng): đó là lỗi, không phải người dùng dừng.

### 5. Hỏi signal, đừng đoán từ lỗi

Khi dừng, provider ném lỗi. Làm sao phân biệt với lỗi mạng thật?

Có thể xét loại lỗi, `APIUserAbortError`. Nhưng khi kết nối bị cắt, lỗi ném ra có thể thuộc loại khác, và provider khác sẽ có loại lỗi khác. htcode hỏi thẳng nguồn: `signal.aborted` có bật không? Có thì đó là người dùng dừng, trả về `interrupted`.

Lệnh dừng cũng luôn được xét **trước** trần chi phí. Nếu cả hai cùng xảy ra, lý do là `interrupted`.

### 6. Chi phí của lượt bị dừng

Tùy vào lúc bạn bấm dừng:

- Dừng khi **tool đang chạy**, như ví dụ ở phần 3: câu trả lời của model đã nhận đủ, nên chi phí chính xác.
- Dừng khi **model đang viết**, đã nhận `message_start`: token đã xử lý vẫn bị tính tiền, nhưng số cuối cùng chưa kịp đến. htcode cộng token input, đánh dấu `incomplete: true`. Chi phí hiển thị là **cận dưới**, nghĩa là chi phí thật bằng hoặc cao hơn.
- Dừng **trước cả `message_start`**: không có số nào để cộng, nên chi phí hiển thị và trần chi phí đều có thể thấp hơn thực tế.

Xem thêm `streaming.md`, phần 5.

### 7. Trạng thái của một lần gọi tool

| `status`      | Nghĩa là                                           |
| ------------- | -------------------------------------------------- |
| `completed`   | Chạy xong                                          |
| `failed`      | Chạy và báo lỗi                                    |
| `declined`    | Người dùng từ chối                                 |
| `interrupted` | Bị hủy giữa chừng, hoặc bị dừng khi đang chờ duyệt |

### Tóm lại

- Signal chỉ báo, mỗi bên tự dọn phần của mình.
- Dừng lúc nào thì mỗi `tool_use` cũng có `tool_result`, và marker đứng cuối.
- Muốn biết có phải người dùng dừng không thì hỏi `signal.aborted`.

## Trong code của mình

Theo thứ tự các chỗ có thể bị dừng trong một lượt:

1. `packages/core/src/agent/loop.ts:159`: signal đã bật từ đầu thì không gửi request, không nối câu của người dùng.
2. `packages/core/src/agent/loop.ts:207`: stream lỗi mà signal đang bật thì trả `interrupted`. Dòng 205 ghi token với `incomplete`.
3. `packages/core/src/agent/loop.ts:236`: dừng ngay sau khi nhận câu trả lời, xét trước trần chi phí ở dòng 241.
4. `packages/core/src/agent/loop.ts:254`: nhóm tool chưa chạy thì chỉ trả `notExecuted`.
5. `packages/core/src/agent/loop.ts:171`: `finishInterrupted` nối marker.
6. `packages/core/src/tools/bash.ts:168`: giết process group khi signal bật. Dòng 107: signal đã bật thì không chạy lệnh.
7. `packages/core/src/server/server.ts:270`: `interrupt` nhận `turn/interrupt` từ UI và gọi `abort()` (dòng 275).
8. `examples/drive-agent.mjs:209`: `--interrupt-after` gửi `turn/interrupt` sau khi tool đầu tiên bắt đầu.

CLI không truyền signal. Bấm Ctrl-C ở CLI thì `packages/core/src/signals.ts:8` giết các lệnh `bash` đang chạy rồi thoát luôn.

## Tài liệu gốc

- https://developer.mozilla.org/en-US/docs/Web/API/AbortController

## Câu hỏi tự kiểm tra

1. Vì sao vòng lặp kiểm tra `signal.aborted` thay vì lớp lỗi `APIUserAbortError`?
2. Dừng giữa ba tool ghi: lịch sử cuối trông thế nào, marker ở đâu?
3. Dừng khi model đang viết: vì sao chi phí hiển thị là cận dưới?

## Ngày học / mốc

2026-12-21, M3
