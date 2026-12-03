# Function calling (tool use)

## Keyword để tìm

tool use, function calling, input_schema, tool_use, tool_result, is_error, tool_use_id

## Giải thích ngắn

Model không tự chạy gì cả. Ta khai báo tool trong `tools` gồm `name`, `description` và `input_schema` (JSON Schema của tham số). Model chỉ trả lời bằng ý định gọi tool.
Khi muốn gọi, response có block `tool_use` {id, name, input} và `stop_reason: "tool_use"`.
Code của mình chạy tool thật, rồi gửi lượt `user` tiếp theo chứa block `tool_result` {tool_use_id, content}. `tool_use_id` phải khớp `id` của block tool_use tương ứng.
Nếu tool lỗi, vẫn trả `tool_result` với `is_error: true` và nội dung lỗi để model tự điều chỉnh, không ném lỗi làm sập vòng lặp.
Một lượt assistant có thể chứa nhiều `tool_use`; tất cả `tool_result` tương ứng gửi chung trong một message `user`.
Lặp lại đến khi `stop_reason` không còn là `tool_use`: đó chính là vòng lặp agent.

## Trong code của mình

- `packages/providers/src/anthropic/types.ts:35-39`: `ToolDefinition`; `:13-18` `ToolUseBlock`; `:20-25` `ToolResultBlock`.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview

## Câu hỏi tự kiểm tra

1. Ai thực sự chạy tool: model hay code của mình? Model "gọi" tool nghĩa là gì?
2. Vì sao lỗi tool nên trả về qua `is_error: true` thay vì ném exception?
3. Nếu model trả 2 block `tool_use` trong một lượt, lượt kế tiếp phải gửi gì và `tool_use_id` dùng để làm gì?

## Ngày học / mốc

2026-12-03, M1
