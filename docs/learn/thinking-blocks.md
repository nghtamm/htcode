# Thinking block và effort

## Keyword để tìm

extended thinking, adaptive thinking, thinking block, signature, redacted_thinking, effort, output_config, preserve thinking blocks

## Giải thích ngắn

### 1. Thinking block là gì

Trước khi trả lời, model có thể "nghĩ". Phần nghĩ nằm trong một block riêng, đứng trước chữ và tool:

```json
[
  { "type": "thinking", "thinking": "...", "signature": "EqQBCg..." },
  { "type": "text", "text": "Hàm sum đang trừ thay vì cộng." },
  { "type": "tool_use", "id": "toolu_1", "name": "edit_file", "input": {} }
]
```

`signature` là chữ ký do API tạo ra. Ta không đọc được và cũng không cần đọc. Nó để API kiểm tra block có bị sửa hay không.

### 2. `effort`: chỉnh mức nỗ lực

Có hai cách điều khiển việc nghĩ:

- **Ngân sách cố định** (cách cũ): ta định trước số token được nghĩ. Câu dễ cũng có ngân sách lớn, câu khó lại có thể thiếu.
- **Adaptive thinking**: model tự quyết nghĩ nhiều hay ít theo độ khó. Ta chỉ gợi ý mức nỗ lực bằng `output_config.effort`, từ `low` đến `max`.

htcode chỉ gửi `effort`, không gửi trường `thinking`. Khi thiếu trường đó, có nghĩ hay không là theo mặc định của từng model; Haiku 5.5, model mặc định của htcode, dùng adaptive thinking. Vì vậy câu dễ có thể không có block `thinking` nào.

Mức `effort` mặc định của htcode là `low` cho rẻ. Sửa `a - b` thành `a + b` thì `low` là đủ.

### 3. Phải gửi lại nguyên vẹn

API không nhớ gì, nên mỗi lượt ta gửi lại cả lịch sử, trong đó có block `thinking` của các lượt trước. Xét ví dụ:

1. Lượt 1: model nghĩ "hàm đang trừ, cần sửa rồi chạy test", rồi gọi `edit_file`.
2. htcode chạy tool, gửi kết quả.
3. Lượt 2: model cần mạch nghĩ ở lượt 1 để biết bước tiếp theo là chạy test.

Nếu ta đụng vào block `thinking`:

- **Sửa** nội dung: chữ ký không còn khớp, API có thể báo lỗi.
- **Bỏ** hoặc **đảo thứ tự**: API có thể báo lỗi, hoặc model mất mạch suy luận.

### 4. Cách an toàn nhất: đừng đụng vào

Lưu `content` của response **y nguyên** vào lịch sử. Không lọc, không dựng lại.

Vì sao không tự dựng lại message chỉ từ phần `text` và `tool_use`?

- Dễ làm rơi `signature` hoặc đổi thứ tự.
- Có block loại lạ, ví dụ `redacted_thinking`, hoặc loại mới ra sau này. Code không biết chúng nên sẽ bỏ mất.

### 5. Những tham số không gửi

htcode không gửi `temperature`, `top_p` và `top_k`: chúng không dùng cùng thinking được.

### Tóm lại

- Block `thinking` là phần nghĩ của model, có chữ ký để chống sửa.
- `effort` là gợi ý mức nỗ lực, model tự quyết nghĩ bao nhiêu.
- Lưu response thế nào thì gửi lại y như thế.

## Trong code của mình

1. `packages/core/src/agent/loop.ts:189`: truyền `output_config.effort` vào request.
2. `packages/core/src/agent/loop.ts:216`: nối `response.content` vào lịch sử, không đổi gì.
3. `packages/core/src/agent/defaults.ts:3`: mức `effort` mặc định.

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/extended-thinking

## Câu hỏi tự kiểm tra

1. Vì sao phải gửi lại block `thinking` kèm `signature` nguyên vẹn thay vì chỉ giữ phần `text`?
2. `effort` điều khiển điều gì, và adaptive thinking khác thinking có ngân sách cố định ở chỗ nào?
3. Vì sao lưu nguyên `content` của response an toàn hơn tự dựng lại message assistant?

## Ngày học / mốc

2026-12-03, M1
