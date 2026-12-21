# Hủy một lượt đang chạy (AbortController)

## Keyword để tìm

AbortController, AbortSignal, cancellation, interrupt, APIUserAbortError, process group, SIGKILL, tool_use pairing, partial message, billed tokens

## Giải thích ngắn

`AbortController` tạo ra một `AbortSignal`. Người gọi giữ controller và gọi `abort()`; mọi bên cần dừng thì nhận cùng một `signal` và lắng nghe sự kiện `abort` (hoặc đọc `signal.aborted`). Signal không tự dừng được gì: mỗi bên phải tự dọn phần của mình. Trong htcode có ba bên nghe: provider (truyền signal cho SDK, SDK đóng kết nối HTTP và ném `APIUserAbortError`), vòng lặp `runAgent` (kiểm tra `signal.aborted` giữa các bước), và tool `bash` (giết cả process group của lệnh đang chạy).
Vì lỗi khi bị hủy chỉ là một lỗi ném ra, vòng lặp không dựa vào lớp lỗi mà hỏi thẳng `signal.aborted`: stream ném lỗi lúc signal đã abort nghĩa là người dùng dừng, không phải lỗi thật, nên trả `stopReason: "interrupted"` thay vì ném lại.
Lịch sử phải còn hợp lệ sau khi dừng, vì thread sẽ được dùng tiếp ở lượt sau. Hai quy tắc: (1) message assistant dở dang không bao giờ được nối vào lịch sử; (2) mọi `tool_use` đã nối phải có đúng một `tool_result`. Nên tool nào chưa kịp chạy vẫn được trả lời bằng `is_error` với nội dung `Not executed: interrupted by the user`, và mọi kết quả của một response vẫn nằm trong MỘT message user, theo thứ tự `tool_use`. Tool đang chạy thì để nó tự dừng (bash bị kill thì trả lỗi, các tool khác chạy nốt) và giữ kết quả.
Cuối cùng vòng lặp nối thêm một message user `[The user interrupted this turn.]`, để lượt sau model biết việc trước đã bị dừng chứ không tự làm tiếp. Không nối khi signal đã abort từ trước lúc có prompt, và không nối khi stream lỗi thật.
Token đã sinh ra vẫn bị tính tiền dù ta bỏ response: server không biết ta dừng nên phần input (từ `message_start`) đã tính, và phần output đã sinh cũng thế, nhưng ta không nhận được số cuối. Vì vậy chỉ cộng phần input đã biết và đánh dấu `incomplete: true`, chi phí hiển thị là cận dưới.
Mỗi `tool_result` có `status`: `interrupted` nếu chính tool bị hủy giữa chừng, `failed` nếu `isError` vì lý do khác, `declined` (người dùng từ chối ở bước phê duyệt, xem human-in-the-loop.md), còn lại là `completed`.

## Trong code của mình

- `packages/core/src/agent/loop.ts:92`: `RunAgentOptions.signal`; `:114` đưa signal vào `ToolContext`; `:158` signal đã abort từ đầu thì không gửi request, không nối prompt (kiểm tra TRƯỚC trần chi phí: lệnh dừng của người dùng thắng); `:186` truyền `{ signal }` cho provider.
- `packages/core/src/agent/loop.ts:228`: abort sau response có `tool_use` thì thắng trần chi phí: mọi `tool_use` được trả lời `Not executed: interrupted by the user` rồi trả `interrupted`.
- `packages/core/src/agent/loop.ts:171` (`finishInterrupted`) nối marker `[The user interrupted this turn.]` ở mọi chỗ trả `interrupted` sau khi prompt đã vào lịch sử.
- `packages/core/src/agent/loop.ts:197`: stream ném lỗi mà `signal.aborted` thì ghi token `incomplete` rồi trả `interrupted` (không nối message dở dang).
- `packages/core/src/agent/loop.ts:246`: batch chưa bắt đầu mà đã abort thì trả `notExecuted` (`:301`) thay vì chạy; `:263` ánh xạ `status` của `tool_result`; `:292` abort giữa batch cuối thì giữ kết quả, không gửi request tiếp.
- `packages/core/src/tools/bash.ts:107`: signal đã abort thì không spawn; `:168` listener `abort` giết process group (`killGroup`) và chờ pipe đóng (`armGrace`); gỡ listener trong `finish` (`:157`).
- `packages/core/src/tools/types.ts:8` `ToolContext.signal`, `:15` `ToolOutcome.interrupted`.
- `examples/drive-agent.mjs:201`: với `--interrupt-after`, đồng hồ chạy từ lúc tool đầu tiên bắt đầu; hết giờ mà turn còn chạy thì script gửi `turn/interrupt` (`:202`).

## Tài liệu gốc

- https://developer.mozilla.org/en-US/docs/Web/API/AbortController
- https://nodejs.org/api/globals.html#class-abortcontroller
- https://platform.claude.com/docs/en/build-with-claude/streaming

## Câu hỏi tự kiểm tra

1. Vì sao vòng lặp kiểm tra `signal.aborted` thay vì kiểm tra lớp lỗi `APIUserAbortError`?
2. Người dùng dừng khi model vừa gọi ba tool ghi và tool đầu đang chạy: lịch sử cuối cùng trông thế nào, và vì sao hai tool sau vẫn phải có `tool_result`?
3. Response bị bỏ giữa chừng nhưng vẫn tốn tiền: ta cộng phần nào vào tổng và vì sao đánh dấu `incomplete`?

## Ngày học / mốc

2026-12-21, M3
