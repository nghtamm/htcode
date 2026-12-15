# Gọi tool song song

## Keyword để tìm

parallel tool calls, multiple tool_use blocks, read-only tool, concurrency, Promise.all, tool_result order, batching

## Giải thích ngắn

Trong một response, model có thể trả NHIỀU block `tool_use` cùng lúc (ví dụ đọc 3 file một lượt). Vòng lặp phải trả lời tất cả bằng MỘT message `user` chứa các `tool_result`, theo đúng thứ tự `tool_use`, mỗi `tool_use` đúng một kết quả (lỗi thì `is_error: true`).
Các tool chỉ đọc (read_file, list_files...) không đổi trạng thái nên có thể chạy chồng lên nhau: thứ tự hoàn thành không ảnh hưởng kết quả. Tool ghi (edit_file, bash...) thì không: nó có thể đổi thứ mà tool đọc trước hoặc sau nó thấy, nên phải chạy một mình, đúng vị trí.
Cách làm của htcode: duyệt các `tool_use` theo thứ tự, cắt thành các batch gồm các tool chỉ đọc liền kề nhau; tool ghi là một batch riêng. Mỗi batch chạy bằng `Promise.all`, các batch chạy lần lượt. Kết quả luôn giữ thứ tự `tool_use` dù tool nào xong trước. Tool không tồn tại coi như chỉ đọc (nó chỉ trả lỗi).
Mỗi tool khai báo `readOnly` (bắt buộc) trong kiểu `Tool`, để thêm tool mới mà quên khai báo sẽ bị lỗi typecheck.

## Trong code của mình

- `packages/core/src/tools/types.ts:17`: trường `readOnly` của `Tool`.
- `packages/core/src/agent/loop.ts:205`: `batchToolUses` (cắt batch) và vòng chạy batch trong `runAgent` (dòng 174); `runTool` (dòng 221) vẫn bọc lỗi thành `is_error`; listener `onEvent` ném lỗi trong batch thì bị bỏ qua (`safeEmit`, dòng 166) để mọi `tool_use` vẫn có kết quả.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls

## Câu hỏi tự kiểm tra

1. Vì sao hai tool đọc có thể chạy song song nhưng `edit_file` thì phải chạy một mình?
2. Nếu `read_a` xong sau `read_b`, `tool_result` nào đứng trước trong message gửi lại model, và vì sao?
3. Với chuỗi `[read, write, read]`, vì sao không gộp hai `read` vào một batch?

## Ngày học / mốc

2026-12-15, M2
