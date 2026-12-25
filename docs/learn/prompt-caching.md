# Prompt caching

## Keyword để tìm

prompt caching, cache_control, ephemeral, prefix match, cache_read_input_tokens, cache_creation_input_tokens, cache write, cache read, minimum cacheable prompt

## Giải thích ngắn

### 1. Vấn đề

API không nhớ gì, nên mỗi lượt agent gửi lại toàn bộ prompt: danh sách tool, system prompt và cả lịch sử. Sửa một lỗi nhỏ mất 5 lượt thì phần đầu giống hệt nhau được gửi và tính tiền 5 lần.

**Prompt caching** cho API lưu lại phần đầu đã xử lý. Lượt sau API chỉ đọc lại phần đó, nên rẻ và nhanh hơn nhiều.

### 2. Một ví dụ

Số liệu dưới đây là ví dụ cho dễ hình dung:

| Lượt | Prompt gồm                   | Đọc từ cache | Ghi vào cache |
| ---- | ---------------------------- | ------------ | ------------- |
| 1    | 3000 token đầu               | 0            | 3000          |
| 2    | 3000 token cũ, 500 token mới | 3000         | 500           |
| 3    | 3500 token cũ, 800 token mới | 3500         | 800           |

Mỗi lượt chỉ phải xử lý phần mới. Phần cũ đọc lại từ cache.

### 3. Cache khớp theo phần đầu (prefix)

Mỗi request có một **điểm cache**. API lưu toàn bộ phần từ đầu prompt đến điểm đó thành một bản cache. Request sau dùng lại được bản cache khi phần đầu của nó **giống hệt từng byte** với bản đã lưu. Khác một byte là bản đó không dùng được.

Thứ tự so sánh luôn là: **tools, rồi system, rồi messages**. Phần ổn định nằm trước, phần thay đổi nằm sau. Nối thêm message vào cuối thì không ảnh hưởng gì phần trước.

Thử đặt giờ hiện tại vào system prompt: `Bây giờ là 10:31`. Lượt sau thành `10:32`. Mọi bản cache đã lưu đều chứa `10:31` nên không bản nào khớp: htcode mất **toàn bộ** cache và phải trả tiền ghi lại từ đầu. Danh sách tool đứng trước và không đổi, nhưng cũng không được dùng lại, vì htcode không đặt điểm cache riêng ngay sau tools.

### 4. Những thứ làm mất cache mà không báo lỗi

- Đổi nội dung hoặc thứ tự tool.
- Đổi system prompt, ví dụ chèn giờ hoặc id ngẫu nhiên.
- Đổi model.
- Sửa message cũ trong lịch sử.
- Đổi thứ tự key khi chuyển object thành JSON.

Dấu hiệu nhận biết: `cache_read_input_tokens` bằng 0 ở các lượt sau.

### 5. Cách bật

Đặt `cache_control: { type: "ephemeral" }` ở cấp cao nhất của request. API tự đặt điểm cache vào block cuối cùng có thể cache, ta không cần đánh dấu từng block.

Prompt phải dài ít nhất 512 token (với các model đang dùng) mới được cache. Ngắn hơn thì API bỏ qua, không báo lỗi.

### 6. Đọc `usage` và tính tiền

| Trường                        | Là phần nào                       | Giá so với input thường |
| ----------------------------- | --------------------------------- | ----------------------- |
| `cache_creation_input_tokens` | Vừa ghi vào cache                 | 1.25x                   |
| `cache_read_input_tokens`     | Đọc từ cache                      | 0.1x                    |
| `input_tokens`                | Phần **sau** điểm cache cuối cùng | 1x                      |

Tổng token của prompt là **cả ba cộng lại**. Chỉ nhìn `input_tokens` sẽ tưởng prompt rất ngắn.

Mức 0.1x là của Haiku 5.5, model mặc định của htcode. Trong bảng giá của htcode, Sonnet 5.5 và Opus 5.5 đọc cache chỉ tốn 0.05x.

Ví dụ với lượt 2 ở trên: 3000 token đọc cache tính như 300 token, 500 token ghi cache tính như 625. Tổng cộng như 925 token thay vì 3500.

### Tóm lại

- Cache lưu phần đầu của prompt, khớp từng byte từ đầu.
- Giữ tools và system không đổi, lịch sử chỉ nối thêm.
- Ghi cache đắt hơn một chút, đọc cache rẻ hơn nhiều, nên có lợi ngay từ lần đọc đầu tiên.

## Trong code của mình

1. `packages/core/src/agent/loop.ts:191`: mọi request đều có `cache_control`. `system` (dòng 186) và `tools` (dòng 188) giống hệt nhau ở mọi lượt.
2. `packages/core/src/agent/thread-state.ts:26`: system prompt chỉ dựng một lần cho cả thread.
3. `packages/providers/src/anthropic/pricing.ts:41`: `costUsd` tính tiền từ bốn loại token (input, output, ghi cache, đọc cache). Bảng giá ở dòng 19.

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/prompt-caching

## Câu hỏi tự kiểm tra

1. Vì sao thứ tự tools -> system -> messages quan trọng với cache, và điều gì xảy ra nếu system prompt chứa giờ hiện tại?
2. Một response có `input_tokens: 200`, `cache_read_input_tokens: 9000`, `cache_creation_input_tokens: 0`. Prompt thực tế dài bao nhiêu token và phần nào được tính giá 0.1x?
3. Prompt chỉ có 300 token và đã đặt `cache_control`. Vì sao `cache_creation_input_tokens` vẫn bằng 0?

## Ngày học / mốc

2026-12-14, M2
