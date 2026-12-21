# Messages API

## Keyword để tìm

Anthropic Messages API, content block, stop_reason, anthropic-version, max_tokens, usage

## Giải thích ngắn

Gọi model bằng một request `POST /v1/messages`. Body gồm `model`, `max_tokens`, `messages` (mảng lượt hội thoại), tùy chọn `system` (chuỗi riêng, không nằm trong `messages`) và `tools`.
Mỗi message có `role` là `user` hoặc `assistant` và `content` là chuỗi hoặc mảng content block (`text`, `thinking`, `tool_use`, `tool_result`...). API không giữ trạng thái: mỗi lần gọi phải gửi lại toàn bộ lịch sử.
Response trả `content` (mảng block của assistant), `usage` (số token vào/ra, cache) và `stop_reason` cho biết vì sao model dừng: `end_turn` (xong), `max_tokens` (bị cắt), `tool_use` (model muốn gọi tool).
Header bắt buộc: `x-api-key`, `anthropic-version` (chốt phiên bản hành vi API, không đổi theo model) và `content-type: application/json`. Lưu ý: SDK 1.21.0 gửi API key dưới dạng `Authorization: Bearer <key>` thay vì header `x-api-key` thô.
Lỗi trả body `{"type":"error","error":{"type":"...","message":"..."}}` kèm HTTP status (401 sai key, 429 quá tải rate limit, 529 quá tải server).
Block lạ (type chưa biết) và block `thinking` có `signature` phải giữ nguyên khi gửi lại ở lượt sau.

## Trong code của mình

- `packages/providers/src/anthropic/client.ts:16`: `createAnthropicProvider` gọi Messages API qua `@anthropic-ai/sdk`; `types.ts` chỉ là alias của kiểu trong SDK.
- So với `fetch` thuần, SDK có sẵn retry, lỗi có kiểu (`APIError` kèm `status`) và đầy đủ kiểu cho request/response.

## Tài liệu gốc

- https://platform.claude.com/docs/en/api/messages

## Câu hỏi tự kiểm tra

1. Vì sao mỗi request phải gửi lại toàn bộ `messages`? Hệ quả với chi phí và context là gì?
2. `stop_reason: "tool_use"` khác `"end_turn"` ở điểm nào, và code vòng lặp agent sẽ làm gì với từng giá trị?
3. Vì sao phải giữ nguyên block `thinking` (kèm `signature`) và block lạ khi gửi lại lịch sử?

## Ngày học / mốc

2026-12-03, M1
