# Người duyệt trong vòng lặp (human-in-the-loop)

## Keyword để tìm

human-in-the-loop, approval, permission prompt, decline, deny by default, fail closed, requestApproval, AbortSignal, tool_result is_error

## Giải thích ngắn

Tool ghi (`edit_file`, `bash`) làm thay đổi máy của người dùng, nên trước khi chạy, vòng lặp có thể hỏi người dùng qua một callback `requestApproval(call, signal)`. Chỗ hỏi nằm giữa hai sự kiện: `tool_call` (model đã đề nghị) và `tool_result` (kết quả cuối). Chỉ tool đã biết và có `readOnly: false` mới bị hỏi; tool chỉ đọc và tool không tồn tại thì không. Không có callback thì không hỏi gì cả, CLI chạy như M2.
Từ chối KHÔNG phải ngoại lệ mà là một `tool_result` với `is_error: true` và nội dung `Declined by the user.` (kèm ` Reason: ...` nếu người dùng ghi lý do). Lý do: lịch sử phải giữ quy tắc mỗi `tool_use` có đúng một `tool_result`, và model cần đọc được lời từ chối để đổi hướng thay vì cả lượt bị sập. Vòng lặp vẫn tiếp tục.
Mặc định là "không" (fail closed): chỉ giá trị có `decision` đúng bằng `"accept"` mới cho tool chạy. Callback ném lỗi, promise bị reject, trả `undefined`, `null` hay một hình dạng lạ như `{ decision: "yes" }` đều được coi là từ chối. `reason` không phải chuỗi thì bỏ qua.
Trong lúc chờ người dùng, tín hiệu hủy phải cắt cuộc chờ ngay (callback có thể không bao giờ trả lời). Call đó nhận `Not executed: interrupted by the user` với status `interrupted`. Sau khi chờ xong còn phải kiểm tra `signal.aborted` một lần nữa: nếu "accept" đến cùng lúc với abort thì tool không được chạy. Listener `abort` được gỡ khi cuộc chờ kết thúc, và nếu callback reject muộn sau khi ta đã bỏ cuộc chờ thì lỗi đó được bắt, không để thành unhandled rejection.
M5 sẽ thêm chế độ quyền (permission mode) và luật cho phép/từ chối theo mẫu, để không phải hỏi từng lần; callback này là chỗ cắm cho các luật đó.

## Trong code của mình

- `packages/core/src/agent/loop.ts:63`: kiểu `ApprovalCall`, `ApprovalDecision`, `RequestApprovalFn`; `:94` `RunAgentOptions.requestApproval`.
- `packages/core/src/agent/loop.ts:256`: chỉ tool đã biết, `readOnly: false` và có callback mới bị hỏi; `:261` kiểm tra lại `signal.aborted` sau khi chờ xong (accept cùng lúc abort thì không chạy); `:269` từ chối thành `tool_result` `is_error` với status `declined`.
- `packages/core/src/agent/loop.ts:309`: `approve`: đua giữa câu trả lời và abort, `.catch` gắn ngay (reject muộn không thành unhandled), chỉ `decision === "accept"` mới cho chạy, `reason` không phải chuỗi hoặc chỉ toàn khoảng trắng thì bỏ qua, mọi thao tác đọc câu trả lời nằm trong khối bị bắt lỗi (getter ném lỗi cũng là từ chối), callback nhận bản sao `structuredClone` của input, gỡ listener trong `finally`.
- `examples/drive-agent.mjs:139`: `approve` là phía client của việc duyệt: in tool và input, hỏi `y/N` trên terminal (`ask`, `:128`); chỉ `y`/`yes` là accept, stdin đóng là decline; `--yes` bỏ qua câu hỏi.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use
- https://code.claude.com/docs/en/permissions

## Câu hỏi tự kiểm tra

1. Vì sao từ chối là một `tool_result` có `is_error` chứ không phải ném ngoại lệ?
2. Callback trả `{ decision: "yes" }` thì chuyện gì xảy ra, và vì sao thiết kế như vậy?
3. "accept" đến cùng lúc với abort: vì sao phải kiểm tra `signal.aborted` lần nữa sau khi chờ?

## Ngày học / mốc

2026-12-21, M3
