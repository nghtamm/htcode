# Hủy một lượt đang chạy (AbortController)

## Keyword để tìm

AbortController, AbortSignal, cancellation, interrupt, APIUserAbortError, process group, SIGKILL, tool_use pairing, partial message, billed tokens

## Giải thích ngắn

Ví dụ: model gọi ba tool ghi, tool đầu đang chạy thì người dùng bấm dừng. Lịch sử phải còn hợp lệ, vì thread dùng tiếp ở lượt sau.

`AbortController` tạo ra một `AbortSignal`. Signal chỉ báo "dừng đi", mỗi bên tự dọn phần của mình. Ba bên nghe signal:

- provider: SDK đóng kết nối HTTP và ném `APIUserAbortError`.
- vòng lặp: kiểm tra `signal.aborted` giữa các bước.
- tool `bash`: giết process group.

Vòng lặp hỏi thẳng `signal.aborted`, không dựa vào lớp lỗi: stream lỗi lúc đã abort nghĩa là người dùng dừng, nên trả `interrupted`. Lệnh dừng luôn được kiểm tra TRƯỚC trần chi phí.

Sau khi dừng, lịch sử giữ các quy tắc:

- Message assistant dở dang không được nối.
- Mỗi `tool_use` có đúng một `tool_result`. Tool chưa chạy được trả lời `is_error` với `Not executed: interrupted by the user`.
- Mọi kết quả của một response nằm trong MỘT message user, theo thứ tự `tool_use`.
- Tool đang chạy tự dừng, kết quả được giữ.
- Bước cuối là message user `[The user interrupted this turn.]`, để lượt sau model không tự làm tiếp việc đã bị dừng. Không nối khi signal đã abort từ trước prompt, hoặc khi stream lỗi thật.

Về tiền: token đã xử lý vẫn bị tính và ta không nhận số cuối. Ta chỉ cộng input từ `message_start`, đánh dấu `incomplete: true`, nên chi phí hiển thị là cận dưới. Request bị dừng trước `message_start` thì không có usage nào, nên chi phí hiển thị và trần chi phí có thể thấp hơn thực tế.

`status` của `tool_result`: `interrupted` (tool bị hủy giữa chừng, hoặc còn đang chờ duyệt), `failed`, `declined`, `completed`.

## Trong code của mình

- `packages/core/src/agent/loop.ts:159`: signal đã abort từ đầu thì không gửi request, không nối prompt; `:171` `finishInterrupted` nối marker.
- `packages/core/src/agent/loop.ts:201`: stream lỗi lúc đã abort thì ghi token `incomplete` rồi trả `interrupted`.
- `packages/core/src/agent/loop.ts:236`: abort sau response có `tool_use` thì thắng trần chi phí; `:254` batch chưa chạy thì trả `notExecuted`.
- `packages/core/src/tools/bash.ts:107`: signal đã abort thì không spawn; `:168` listener `abort` giết process group.
- `examples/drive-agent.mjs:209`: `--interrupt-after` gửi `turn/interrupt` sau khi tool đầu tiên bắt đầu.

## Tài liệu gốc

- https://developer.mozilla.org/en-US/docs/Web/API/AbortController

## Câu hỏi tự kiểm tra

1. Vì sao vòng lặp kiểm tra `signal.aborted` thay vì lớp lỗi `APIUserAbortError`?
2. Dừng giữa ba tool ghi: lịch sử cuối trông thế nào, marker ở đâu?
3. Vì sao chi phí của lượt bị dừng là cận dưới?

## Ngày học / mốc

2026-12-21, M3
