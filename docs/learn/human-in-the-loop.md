# Người duyệt trong vòng lặp (human-in-the-loop)

## Keyword để tìm

human-in-the-loop, approval, permission prompt, decline, deny by default, fail closed, requestApproval, AbortSignal, tool_result is_error

## Giải thích ngắn

Ví dụ: model muốn chạy `bash` với `rm -rf build`. Trước khi chạy, vòng lặp hỏi người dùng qua callback `requestApproval(call, signal)`.

Ai bị hỏi:

- Chỉ tool đã biết và có `readOnly: false`.
- Tool chỉ đọc và tool không tồn tại thì không bị hỏi.
- Không có callback thì không hỏi gì, CLI chạy như M2.

Khi người dùng từ chối:

- Đó KHÔNG phải ngoại lệ, mà là một `tool_result` với `is_error: true` và nội dung `Declined by the user.` (thêm ` Reason: ...` nếu có lý do).
- Mỗi `tool_use` vẫn có đúng một `tool_result`, và model đọc được lời từ chối để đổi hướng.
- Vòng lặp tiếp tục.

Mặc định là "không" (fail closed): chỉ `decision` đúng bằng `"accept"` mới cho tool chạy. Callback ném lỗi (kể cả getter của câu trả lời ném lỗi), reject, trả `undefined`, `null` hay `{ decision: "yes" }` đều là từ chối. `reason` chỉ dùng khi từ chối; trống hoặc không phải chuỗi thì bỏ qua.

Khi người dùng dừng giữa lúc chờ:

- Tín hiệu hủy cắt cuộc chờ ngay, vì callback có thể không bao giờ trả lời.
- Call nhận `Not executed: interrupted by the user` với status `interrupted`.
- Sau cuộc chờ phải kiểm tra `signal.aborted` lần nữa: "accept" đến cùng lúc với abort thì tool không chạy.
- Listener `abort` được gỡ khi hết chờ, và reject muộn được bắt để không thành unhandled rejection.

M5 sẽ thêm permission mode và luật theo mẫu; callback này là chỗ cắm cho chúng.

## Trong code của mình

- `packages/core/src/agent/loop.ts:64`: `ApprovalCall`, `ApprovalDecision`, `RequestApprovalFn`; `:95` `RunAgentOptions.requestApproval`.
- `packages/core/src/agent/loop.ts:264`: chỉ tool đã biết, `readOnly: false`, có callback mới bị hỏi; `:269` kiểm tra lại `signal.aborted`; `:276` từ chối thành `tool_result` `is_error`, status `declined`.
- `packages/core/src/agent/loop.ts:318`: `approve` đua giữa câu trả lời và abort, `.catch` gắn ngay, chỉ `"accept"` cho chạy, callback nhận bản sao `structuredClone` của input.
- `examples/drive-agent.mjs:165`: phía client: in toàn bộ input (ký tự vô hình in thành mã), hỏi `y/N`; chỉ `y`/`yes` là accept, stdin đóng là decline.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use
- https://code.claude.com/docs/en/permissions

## Câu hỏi tự kiểm tra

1. Vì sao từ chối là `tool_result` có `is_error` chứ không phải ngoại lệ?
2. Callback trả `{ decision: "yes" }` thì chuyện gì xảy ra, và vì sao?
3. "accept" đến cùng lúc với abort: vì sao phải kiểm tra `signal.aborted` lần nữa?

## Ngày học / mốc

2026-12-21, M3
