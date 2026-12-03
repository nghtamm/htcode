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

- `packages/core/src/agent/loop.ts:57-127`: `runAgent` (vòng lặp `while` ở `:77`, chạy tool và gói `tool_result` ở `:109-122`, chạm giới hạn lượt ở `:125-126`).
- `packages/core/src/agent/system-prompt.ts:1`: `buildSystemPrompt`.

## Tài liệu gốc

- https://code.claude.com/docs/en/agent-sdk/agent-loop
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls

## Câu hỏi tự kiểm tra

1. Vì sao mọi `tool_result` của một lượt phải nằm trong cùng một message `user`, đúng thứ tự `tool_use`? Điều gì xảy ra nếu tách thành nhiều message?
2. Khi `stop_reason` là `max_tokens` mà content có `tool_use`, vì sao không nên chạy tool đó?
3. Chạm `maxTurns` ngay sau một lượt có `tool_use`: vì sao vẫn phải thêm `tool_result` trước khi dừng?

## Ngày học / mốc

2026-12-03, M1
