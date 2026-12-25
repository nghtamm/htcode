# Messages API

## Keyword để tìm

Anthropic Messages API, content block, stop_reason, anthropic-version, max_tokens, usage

## Giải thích ngắn

### 1. Messages API là gì

Đây là cách duy nhất để nói chuyện với model: gửi một request `POST /v1/messages`, nhận về một response. Mọi thứ agent làm đều xây trên cặp gửi và nhận này.

### 2. Một ví dụ

Bạn bảo agent sửa `sum.js`. Request (đã rút gọn):

```json
{
  "model": "claude-haiku-5-5",
  "max_tokens": 16000,
  "system": "You are htcode, a coding agent...",
  "tools": [{ "name": "read_file", "...": "..." }],
  "messages": [{ "role": "user", "content": "Sửa lỗi trong sum.js" }]
}
```

Response:

```json
{
  "role": "assistant",
  "content": [
    { "type": "text", "text": "Để tôi đọc file trước." },
    { "type": "tool_use", "id": "toolu_1", "name": "read_file", "input": { "path": "src/sum.js" } }
  ],
  "stop_reason": "tool_use",
  "usage": { "input_tokens": 1700, "output_tokens": 60 }
}
```

### 3. Từng phần của request

| Trường       | Nghĩa là                                                                       |
| ------------ | ------------------------------------------------------------------------------ |
| `model`      | Dùng model nào                                                                 |
| `max_tokens` | Model được viết tối đa bao nhiêu token trong lần này                           |
| `messages`   | Các lượt hội thoại, mỗi lượt có `role` là `user` hoặc `assistant`              |
| `system`     | Chỉ dẫn chung cho model. Tùy chọn, là trường riêng, không nằm trong `messages` |
| `tools`      | Các tool model được phép gọi. Tùy chọn                                         |

`content` của một message là một chuỗi, hoặc một mảng **block**. Mỗi block có một loại: `text` (chữ), `thinking` (phần suy nghĩ), `tool_use` (muốn gọi tool), `tool_result` (kết quả tool)...

### 4. Từng phần của response

- `content`: các block model vừa viết.
- `usage`: số token vào, ra và cache. Dùng để tính tiền.
- `stop_reason`: vì sao model dừng.

| `stop_reason` | Nghĩa là                                | Vòng lặp làm gì                         |
| ------------- | --------------------------------------- | --------------------------------------- |
| `end_turn`    | Model nói xong                          | Dừng, trả lời người dùng                |
| `tool_use`    | Model muốn gọi tool và đang đợi kết quả | Chạy tool, gửi kết quả, gọi API lần nữa |
| `max_tokens`  | Bị cắt vì hết số token cho phép         | Dừng, không chạy tool                   |

### 5. API không nhớ gì cả

Mỗi request là độc lập. Muốn model nhớ câu trước thì phải **gửi lại toàn bộ lịch sử** mỗi lần:

- Lần 1 gửi: câu hỏi.
- Lần 2 gửi: câu hỏi, câu trả lời 1, kết quả tool 1.
- Lần 3 gửi: tất cả phần trên, thêm câu trả lời 2 và kết quả tool 2.

Hệ quả: càng nhiều lượt, input càng dài, càng tốn tiền và càng gần giới hạn context. Prompt caching giúp phần gửi lại rẻ hơn: xem `prompt-caching.md`.

Khi gửi lại, block `thinking` (kèm `signature`) và block loại lạ phải giữ nguyên. API kiểm tra chữ ký để biết block không bị sửa, còn block lạ thì ta không hiểu nên không được tự ý bỏ. Xem `thinking-blocks.md`.

### 6. Header và lỗi

Ba header bắt buộc:

- `x-api-key`: API key. SDK 1.21.0 gửi key dưới dạng `Authorization: Bearer <key>` thay cho header này.
- `anthropic-version`: chốt phiên bản hành vi của API. Nó không liên quan đến phiên bản model.
- `content-type: application/json`.

Khi lỗi, API trả HTTP status kèm body `{"type":"error","error":{"type":"...","message":"..."}}`:

| Status | Nghĩa là                       |
| ------ | ------------------------------ |
| 401    | Sai API key                    |
| 429    | Gửi quá nhiều, chạm rate limit |
| 529    | Server của API quá tải         |

### Tóm lại

- Một request chứa toàn bộ hội thoại, một response chứa các block và lý do dừng.
- API không giữ trạng thái: lịch sử do code của mình giữ và gửi lại.
- `stop_reason` cho biết phải làm gì tiếp theo.

## Trong code của mình

1. `packages/providers/src/anthropic/client.ts:16`: `createAnthropicProvider` tạo client của `@anthropic-ai/sdk` với API key và `anthropic-version` (dòng 25). Dòng 32 gửi request.
2. `packages/providers/src/anthropic/types.ts:3`: các kiểu request, response và block. File này chỉ đặt tên ngắn cho kiểu có sẵn trong SDK.
3. `packages/core/src/agent/loop.ts:183`: chỗ điền các trường của request.

So với tự gọi `fetch`, SDK có sẵn việc thử lại, lỗi có kiểu (`APIError` kèm `status`) và đầy đủ kiểu cho request, response.

## Tài liệu gốc

- https://platform.claude.com/docs/en/api/messages

## Câu hỏi tự kiểm tra

1. Vì sao mỗi request phải gửi lại toàn bộ `messages`? Hệ quả với chi phí và context là gì?
2. `stop_reason: "tool_use"` khác `"end_turn"` ở điểm nào, và code vòng lặp agent sẽ làm gì với từng giá trị?
3. Vì sao phải giữ nguyên block `thinking` (kèm `signature`) và block lạ khi gửi lại lịch sử?

## Ngày học / mốc

2026-12-03, M1
