# Thinking block và effort

## Keyword để tìm

extended thinking, adaptive thinking, thinking block, signature, redacted_thinking, effort, output_config, preserve thinking blocks

## Giải thích ngắn

Model có thể "nghĩ" trước khi trả lời; phần nghĩ nằm trong block `thinking` của response, kèm `signature` (chữ ký mã hóa do API tạo ra). Với adaptive thinking, model tự quyết nghĩ nhiều hay ít, và ta chỉnh mức nỗ lực bằng `output_config.effort` (`low` ... `max`).
Khi vòng lặp dùng tool, phải gửi lại block `thinking` NGUYÊN VẸN (giữ `signature`, đúng thứ tự) trong message assistant của lượt trước. API dùng chữ ký để kiểm tra block không bị sửa và để model tiếp tục mạch suy luận qua các lượt tool. Bỏ, sửa hoặc đảo thứ tự block có thể gây lỗi hoặc làm mất mạch.
Cách an toàn nhất: lưu `content` của response y nguyên vào lịch sử, không lọc, không dựng lại. Block loại lạ (ví dụ `redacted_thinking`) cũng giữ nguyên.
Không gửi `temperature`/`top_p`/`top_k` cùng thinking; mình không gửi các tham số này.

## Trong code của mình

- `packages/core/src/agent/loop.ts:92-93`: đẩy `response.content` vào lịch sử không đổi; `:84` truyền `output_config.effort`.

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/extended-thinking

## Câu hỏi tự kiểm tra

1. Vì sao phải gửi lại block `thinking` kèm `signature` nguyên vẹn thay vì chỉ giữ phần `text`?
2. `effort` điều khiển điều gì, và adaptive thinking khác thinking có ngân sách cố định ở chỗ nào?
3. Vì sao lưu nguyên `content` của response an toàn hơn tự dựng lại message assistant?

## Ngày học / mốc

2026-12-03, M1
