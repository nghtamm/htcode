# Vòng lặp agent

## Keyword để tìm

agent loop, tool_use, tool_result, stop_reason, end_turn, max_tokens, refusal, max turns, turn cap, tool_use_id

## Giải thích ngắn

Agent chỉ là một vòng lặp: gửi `messages` + định nghĩa tool lên model, đọc response. Nếu `stop_reason` là `tool_use`, chạy từng tool model yêu cầu, gói kết quả thành các block `tool_result` rồi gửi lại, lặp tiếp. Khi model trả `end_turn` (xong việc) thì dừng.
Quy tắc ghép cặp: mỗi `tool_use` phải có đúng một `tool_result` cùng `tool_use_id`. Toàn bộ `tool_result` của một lượt nằm trong MỘT message `user`, theo đúng thứ tự `tool_use`. Thiếu hoặc lệch thì API trả lỗi 400.
Điều kiện dừng theo `stop_reason`: `end_turn`/`stop_sequence` là xong; `max_tokens` là bị cắt giữa chừng (có thể có `tool_use` dở dang nên KHÔNG chạy tool); `refusal` là model từ chối; giá trị khác thì ghi nhận là "other" và giữ giá trị gốc để gỡ lỗi.
Tool lỗi (không tồn tại, ném exception) không làm sập vòng lặp: trả `tool_result` với `is_error: true` để model tự sửa ở lượt sau.
Giới hạn lượt (`maxTurns`) chặn vòng lặp vô hạn và tốn tiền. Khi chạm giới hạn, yêu cầu bắt buộc là mọi `tool_use` đều có `tool_result` để lịch sử không có `tool_use` mồ côi. Có hai cách: chạy nốt tool của lượt cuối (kết quả model không bao giờ được thấy), hoặc trả `tool_result` giả với `is_error: true` (ví dụ "not executed: turn limit") mà không chạy tool. htcode M1 chọn cách chạy nốt tool.

## Trong code của mình

- `packages/core/src/agent/loop.ts:107-305`: `runAgent` (vòng lặp `while` ở `:177`, chạy tool và gói `tool_result` ở `:251-298`, chạm giới hạn lượt ở `:304`).
- `packages/core/src/agent/system-prompt.ts:1`: `buildSystemPrompt`.

### Giới hạn chi phí và đóng `tool_use` mồ côi

Ngoài `maxTurns`, `runAgent` có `maxCostUsd`: sau mỗi phản hồi, nếu tổng chi phí đã chạm trần mà vòng lặp còn định chạy tool và gửi request tiếp, nó dừng với `max_cost` (`loop.ts:241-248`). Nếu phản hồi vượt trần đã là `end_turn` (không còn tool để chạy) thì vẫn trả `end_turn` như thường. Model không có bảng giá thì ném lỗi ngay từ đầu, trước request đầu tiên (`loop.ts:108-112`).

Khi kết thúc mà không chạy tool (`end_turn`, `max_tokens`, `refusal`, `other`, `max_cost`) nhưng phản hồi cuối có `tool_use`, lịch sử sẽ có `tool_use` mồ côi. Thay vì chạy tool, `closeDanglingToolUses` (`tool-pairing.ts:33`) thêm MỘT message `user` mới chứa `tool_result` với `is_error: true` và nội dung `Not executed: <lý do>`. Quy tắc: không bao giờ sửa hay xóa message cũ (làm vậy phá thinking đã giữ nguyên và prompt cache), chỉ nối thêm message mới. `findUnpairedToolUses` (`tool-pairing.ts:10`) liệt kê id `tool_use` chưa có kết quả, dùng để kiểm tra trong test.

### Lịch sử nằm trong thread

Lịch sử `messages`, tập file đã đọc và tổng token/chi phí không còn là biến cục bộ của `runAgent` mà nằm trong `ThreadState` (`thread-state.ts`). Nhờ vậy một server có thể gọi `runAgent` nhiều lần, mỗi lần một lượt người dùng, trên cùng một thread: model nhớ cuộc trò chuyện và `edit_file` vẫn biết file nào đã được đọc ở lượt trước. System prompt được dựng đúng một lần khi tạo thread, vì chỉ cần đổi một chữ là phần đầu của prompt thay đổi và prompt cache mất tác dụng. Trần chi phí `maxCostUsd` tính trên tổng của cả thread và được kiểm tra ngay đầu `runAgent` (`loop.ts:161-167`), trước khi thêm prompt mới vào lịch sử.

## Tài liệu gốc

- https://code.claude.com/docs/en/agent-sdk/agent-loop
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls

## Câu hỏi tự kiểm tra

1. Vì sao mọi `tool_result` của một lượt phải nằm trong cùng một message `user`, đúng thứ tự `tool_use`? Điều gì xảy ra nếu tách thành nhiều message?
2. Khi `stop_reason` là `max_tokens` mà content có `tool_use`, vì sao không nên chạy tool đó?
3. Chạm `maxTurns` ngay sau một lượt có `tool_use`: vì sao vẫn phải thêm `tool_result` trước khi dừng?

## Ngày học / mốc

2026-12-03, M1
