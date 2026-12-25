# Function calling (tool use)

## Keyword để tìm

tool use, function calling, input_schema, tool_use, tool_result, is_error, tool_use_id

## Giải thích ngắn

### 1. Function calling là gì

Model chỉ viết ra chữ, nó **không tự chạy được gì**. Function calling là cách để model nói "hãy chạy tool này với input này", còn code của mình mới là bên chạy thật.

Giống như một người chỉ đường qua điện thoại: họ nói "mở ngăn kéo thứ hai", bạn mở và kể lại thấy gì, rồi họ nói bước tiếp theo.

### 2. Bốn bước

**Bước 1: khai báo tool.** Trong request, trường `tools` liệt kê các tool model được dùng:

```json
{
  "name": "read_file",
  "description": "Read a text file...",
  "input_schema": {
    "type": "object",
    "properties": { "path": { "type": "string" } },
    "required": ["path"]
  }
}
```

`input_schema` là JSON Schema, mô tả tool nhận những tham số nào.

**Bước 2: model trả lời bằng ý định gọi tool.** Response có `stop_reason: "tool_use"` và block:

```json
{ "type": "tool_use", "id": "toolu_1", "name": "read_file", "input": { "path": "src/sum.js" } }
```

Lúc này chưa có file nào được đọc.

**Bước 3: code của mình chạy tool.** Đọc `src/sum.js` thật trên máy.

**Bước 4: gửi kết quả lại.** Thêm một message `user` vào lịch sử rồi gọi API lần nữa:

```json
{
  "role": "user",
  "content": [
    { "type": "tool_result", "tool_use_id": "toolu_1", "content": "1  export function sum..." }
  ]
}
```

Lặp lại đến khi `stop_reason` không còn là `tool_use`. Đó chính là vòng lặp agent: xem `agent-loop.md`.

### 3. `tool_use_id` để làm gì

Nó nối kết quả với đúng lời gọi. Một câu trả lời có thể chứa nhiều `tool_use`, ví dụ đọc hai file:

- `toolu_1`: đọc `src/sum.js`
- `toolu_2`: đọc `test/sum.test.js`

Ta gửi lại **một** message `user` chứa **cả hai** `tool_result`. Nhờ `tool_use_id`, model biết nội dung nào là của file nào.

### 4. Tool bị lỗi thì sao

Giả sử model đọc nhầm `src/summ.js`, file không tồn tại. Ta không ném exception làm sập vòng lặp, mà vẫn trả kết quả:

```json
{
  "type": "tool_result",
  "tool_use_id": "toolu_1",
  "is_error": true,
  "content": "Cannot read 'src/summ.js'..."
}
```

Model đọc được lỗi và tự sửa, ví dụ liệt kê thư mục rồi đọc đúng tên. Nếu ném exception, model không bao giờ biết mình sai ở đâu.

### Tóm lại

- Model đề nghị, code của mình chạy.
- Mỗi `tool_use` cần đúng một `tool_result` có cùng id.
- Lỗi cũng là một kết quả, đánh dấu bằng `is_error: true`.

## Trong code của mình

1. `packages/providers/src/anthropic/types.ts:8`: `ToolDefinition` (bước 1). Dòng 6 là `ToolUseBlock` (bước 2), dòng 7 là `ToolResultBlock` (bước 4).
2. `packages/core/src/tools/read-file.ts:8`: một tool thật, gồm phần khai báo và hàm `execute`.
3. `packages/core/src/agent/loop.ts:369`: `runTool` chạy tool (bước 3) và biến exception thành kết quả lỗi.
4. `packages/core/src/agent/loop.ts:287`: tạo block `tool_result`. Dòng 298 gửi mọi kết quả trong một message `user`.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview

## Câu hỏi tự kiểm tra

1. Ai thực sự chạy tool: model hay code của mình? Model "gọi" tool nghĩa là gì?
2. Vì sao lỗi tool nên trả về qua `is_error: true` thay vì ném exception?
3. Nếu model trả 2 block `tool_use` trong một lượt, lượt kế tiếp phải gửi gì và `tool_use_id` dùng để làm gì?

## Ngày học / mốc

2026-12-03, M1
