# Streaming (SSE)

## Keyword để tìm

streaming, server-sent events, SSE, message_start, content_block_delta, text_delta, input_json_delta, message_delta, message_stop, finalMessage, eager_input_streaming

## Giải thích ngắn

Thay vì chờ cả response rồi mới nhận một cục JSON, ta gửi `stream: true` và API trả về một dòng sự kiện SSE (server-sent events) trên cùng một kết nối HTTP. Thứ tự luôn là: `message_start` (có `usage` ban đầu), rồi với mỗi block `content_block_start`, nhiều `content_block_delta` (`text_delta` cho chữ, `input_json_delta` cho input của tool, `thinking_delta` và `signature_delta` cho thinking), `content_block_stop`; cuối cùng `message_delta` (có `stop_reason` và `usage` cuối) và `message_stop`. Giữa chừng có thể có `ping` và sự kiện `error`.
Lợi ích chính: người dùng thấy chữ chạy ngay khi model viết. Nhưng vòng lặp agent KHÔNG chạy tool theo từng delta: `input_json_delta` chỉ là các mảnh JSON chưa hợp lệ, và `stop_reason` chỉ biết ở `message_delta`. Vì vậy provider gom các mảnh thành một message đầy đủ (SDK làm việc này trong `finalMessage()`), vòng lặp chờ message đủ rồi mới chạy tool, và nối vào lịch sử đúng như nhận được.
Stream đứt giữa chừng (mất mạng, sự kiện `error`, thiếu `message_stop`) thì KHÔNG thử lại: ta đã in một phần chữ cho người dùng và một message dở dang không được nối vào lịch sử, thử lại sẽ tốn tiền lần nữa và in lặp. Lỗi được ném ra, token đã dùng (từ `message_start`) vẫn được cộng vào tổng và đánh dấu `incomplete`, nghĩa là chi phí hiển thị là cận dưới.
`eager_input_streaming` (stream input của tool từng phần, trước khi JSON hoàn chỉnh) được để TẮT. Lý do chính là an toàn: input có thể bị cắt ngầm, ví dụ một `new_string` ngắn hơn ý model rồi vẫn được ghi vào file. Thêm nữa, ta chỉ chạy tool khi message đủ, nên không hưởng lợi gì từ nó.

## Trong code của mình

- `packages/providers/src/provider.ts:3`: kiểu `ModelStreamEvent` và `ModelProvider` (ba loại sự kiện: `message_start`, `text_delta`, `message`).
- `packages/providers/src/anthropic/client.ts:16`: `createAnthropicProvider` bọc `client.messages.stream`; dòng 40 lấy message đầy đủ bằng `finalMessage()`; người dùng dừng giữa chừng thì `for await` tự đóng stream và hủy request HTTP.
- `packages/core/src/agent/loop.ts:182`: vòng `for await` đọc stream, phát `text_delta` (dòng 196); dòng 200 ném lỗi nếu stream hết mà không có `message`; dòng 208 cộng token từ `message_start` và phát `turn_usage` với `incomplete: true` rồi ném lại lỗi.
- `packages/core/src/cli/print.ts:36`: `createEventPrinter` ghi từng delta không xuống dòng, `assistant_text` (hoặc sự kiện khác khi stream lỗi giữa chừng) kết thúc dòng; `main.ts:44` dùng nó.
- `examples/drive-agent.mjs:196`: script ngoài in từng `item/delta` ngay khi nhận, không chờ hết câu.

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/streaming
- https://platform.claude.com/docs/en/api/messages-streaming

## Câu hỏi tự kiểm tra

1. Vì sao vòng lặp vẫn phải chờ message đầy đủ mới chạy tool, dù chữ đã hiện ra từng phần?
2. Stream bị đứt sau khi đã in một nửa câu trả lời: vì sao không thử lại request, và token đã dùng được tính thế nào?
3. `input_json_delta` khác `text_delta` ở điểm nào, và vì sao không parse được từng mảnh?

## Ngày học / mốc

2026-12-21, M3
