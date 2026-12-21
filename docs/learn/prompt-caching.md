# Prompt caching

## Keyword để tìm

prompt caching, cache_control, ephemeral, prefix match, cache_read_input_tokens, cache_creation_input_tokens, cache write, cache read, minimum cacheable prompt

## Giải thích ngắn

Mỗi lượt của vòng lặp agent gửi lại toàn bộ prompt (tools, system, lịch sử messages). Prompt caching cho API lưu lại phần đầu của prompt đã xử lý, lượt sau chỉ cần đọc lại thay vì tính lại, nên rẻ và nhanh hơn nhiều.
Cache khớp theo PREFIX: API so sánh từng byte từ đầu request, khớp đến đâu thì dùng cache đến đó. Thứ tự prefix là tools -> system -> messages, nên phần ổn định (tools, system) phải nằm trước và không được đổi giữa các lượt.
Cách bật đơn giản nhất: đặt `cache_control: { type: "ephemeral" }` ở cấp cao nhất của request. API tự gắn điểm cache vào block cacheable cuối cùng, mình không cần tự đánh dấu từng block.
Có độ dài tối thiểu để cache (512 token với các model đang dùng); prompt ngắn hơn thì không được cache và không báo lỗi.
Giá: ghi cache (lần đầu) = 1.25x giá input, đọc cache = 0.1x giá input. Trong `usage`: `cache_creation_input_tokens` là phần vừa ghi, `cache_read_input_tokens` là phần đọc từ cache, `input_tokens` chỉ là phần SAU điểm cache cuối cùng (không cache). Tổng token prompt = cả ba cộng lại.
Những thứ làm cache mất hiệu lực mà không báo lỗi: đổi thứ tự hoặc nội dung tools, đổi system prompt (ví dụ chèn timestamp, id ngẫu nhiên), đổi model, sửa message cũ trong lịch sử, đổi thứ tự key khi serialize JSON. Chỉ cần một byte khác trong prefix là cache miss từ điểm đó trở đi.

## Trong code của mình

- `packages/core/src/agent/loop.ts:184`: request luôn có `cache_control: { type: "ephemeral" }`; `system` (dòng 179) và `tools` (dòng 181) dựng một lần, giống hệt nhau mọi lượt.
- `packages/providers/src/anthropic/pricing.ts:41`: `costUsd` tính tiền từ 4 loại token (input, output, cache write, cache read).

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/prompt-caching

## Câu hỏi tự kiểm tra

1. Vì sao thứ tự tools -> system -> messages quan trọng với cache, và điều gì xảy ra nếu system prompt chứa giờ hiện tại?
2. Một response có `input_tokens: 200`, `cache_read_input_tokens: 9000`, `cache_creation_input_tokens: 0`. Prompt thực tế dài bao nhiêu token và phần nào được tính giá 0.1x?
3. Prompt chỉ có 300 token và đã đặt `cache_control`. Vì sao `cache_creation_input_tokens` vẫn bằng 0?

## Ngày học / mốc

2026-12-14, M2
