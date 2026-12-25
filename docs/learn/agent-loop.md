# Vòng lặp agent

## Keyword để tìm

agent loop, tool_use, tool_result, stop_reason, end_turn, max_tokens, refusal, max turns, turn cap, tool_use_id

## Giải thích ngắn

### 1. Agent là một vòng lặp

Một lần gọi model chỉ cho một câu trả lời. Muốn model làm việc nhiều bước, ta gọi nó trong vòng lặp:

1. Gửi lịch sử và danh sách tool lên model.
2. Model trả lời. Nếu `stop_reason` là `tool_use`, chạy các tool nó yêu cầu.
3. Thêm kết quả vào lịch sử, quay lại bước 1.
4. Nếu `stop_reason` là `end_turn`, dừng.

### 2. Một ví dụ: sửa `sum.js`

| Lượt | Model trả lời                              | htcode làm             |
| ---- | ------------------------------------------ | ---------------------- |
| 1    | Gọi `read_file` với `src/sum.js`           | Đọc file, gửi nội dung |
| 2    | Gọi `edit_file`, đổi `a - b` thành `a + b` | Sửa file, gửi "Edited" |
| 3    | Gọi `bash` với `npm test`                  | Chạy test, gửi output  |
| 4    | "Đã sửa xong", `end_turn`                  | Dừng                   |

Lịch sử lúc cuối là: câu của người dùng, rồi xen kẽ message `assistant` (gọi tool) và message `user` (kết quả tool), cuối cùng là câu trả lời.

### 3. Quy tắc ghép cặp

Đây là quy tắc quan trọng nhất của vòng lặp: **mỗi `tool_use` có đúng một `tool_result` cùng `tool_use_id`**.

Nếu một lượt có ba `tool_use`, cả ba `tool_result` nằm trong **một** message `user` ngay sau đó, theo đúng thứ tự. Thiếu kết quả thì API trả lỗi 400, và cả cuộc trò chuyện không gửi tiếp được.

Tách ba kết quả thành ba message `user` cũng là sai. Theo tài liệu của Anthropic, lịch sử như vậy làm model **ít gọi tool song song hơn** ở các lượt sau, nên agent chậm đi.

### 4. Khi nào dừng

| `stop_reason`               | Nghĩa là          | Vòng lặp làm gì                                   |
| --------------------------- | ----------------- | ------------------------------------------------- |
| `tool_use`                  | Muốn gọi tool     | Chạy tool rồi lặp tiếp                            |
| `end_turn`, `stop_sequence` | Xong việc         | Dừng                                              |
| `max_tokens`                | Bị cắt giữa chừng | Dừng, **không chạy tool**: input có thể còn dở    |
| `refusal`                   | Model từ chối     | Dừng                                              |
| Giá trị khác                | Chưa biết         | Dừng, ghi là `other` và giữ giá trị gốc để gỡ lỗi |

Tool lỗi thì **không** dừng: trả `tool_result` với `is_error: true` để model tự sửa ở lượt sau.

### 5. Hai cái phanh

Model có thể loay hoay mãi, nên vòng lặp có hai giới hạn:

- **`maxTurns`**: số lượt gọi model tối đa. Khi chạm giới hạn, htcode vẫn chạy nốt tool của lượt cuối rồi mới dừng, để mọi `tool_use` đều có kết quả. Cái giá là model không bao giờ được thấy các kết quả cuối này. Cách khác là trả kết quả giả "not executed: turn limit"; htcode chọn cách chạy nốt.
- **`maxCostUsd`**: tổng tiền tối đa. Kiểm tra sau mỗi phản hồi: nếu đã chạm trần mà model còn muốn gọi tool thì dừng với `max_cost`, không chạy tool. Nếu phản hồi đó đã là `end_turn` thì vẫn kết thúc bình thường. Model không có bảng giá thì báo lỗi ngay trước request đầu tiên.

### 6. Dừng giữa chừng: đóng `tool_use` mồ côi

Có lúc vòng lặp dừng khi câu trả lời cuối vẫn còn `tool_use` chưa chạy, ví dụ `max_tokens` hoặc `max_cost`. Để nguyên thì lịch sử vi phạm quy tắc ghép cặp.

Cách xử lý: nối thêm **một** message `user`, trả lời mỗi `tool_use` bằng `is_error: true` và `Not executed: <lý do>`. Không bao giờ sửa hay xóa message cũ, vì làm vậy sẽ hỏng block `thinking` và mất prompt cache.

### 7. Nhiều câu của người dùng trên cùng một thread

Lịch sử, tập file đã đọc và tổng chi phí nằm trong `ThreadState`, không phải biến cục bộ của `runAgent`. Nhờ vậy server gọi `runAgent` nhiều lần trên cùng một thread:

- Model nhớ cuộc trò chuyện trước.
- `edit_file` vẫn biết file nào đã đọc ở lượt trước.
- System prompt chỉ dựng một lần khi tạo thread. Đổi một chữ là prompt cache mất tác dụng.
- Trần `maxCostUsd` tính trên cả thread, và được kiểm tra trước khi thêm câu mới vào lịch sử.

### Tóm lại

- Agent là: gọi model, chạy tool, gửi kết quả, lặp lại đến `end_turn`.
- Dừng vì lý do gì thì mọi `tool_use` cũng phải có `tool_result`.
- Lịch sử chỉ được nối thêm, không sửa phần cũ.

## Trong code của mình

Đi theo một lượt, từ trên xuống trong `packages/core/src/agent/loop.ts`:

1. `packages/core/src/agent/loop.ts:107`: `runAgent`. Dòng 108 đến 112 báo lỗi khi model không có giá, dòng 161 đến 167 kiểm tra trần chi phí của thread.
2. `packages/core/src/agent/loop.ts:177`: vòng `while`, giới hạn bởi `maxTurns`. Dòng 182 gọi model.
3. `packages/core/src/agent/loop.ts:227`: xét `stop_reason` (dòng 227 đến 230). Dòng 241 đến 248 kiểm tra `maxCostUsd`.
4. `packages/core/src/agent/loop.ts:252`: chạy tool. Dòng 298 gửi mọi kết quả trong một message `user`. Dòng 304 là khi chạm `maxTurns`.

Các file liên quan:

- `packages/core/src/agent/tool-pairing.ts:33`: `closeDanglingToolUses` đóng `tool_use` mồ côi. Dòng 10, `findUnpairedToolUses`, tìm id chưa có kết quả, dùng trong test.
- `packages/core/src/agent/thread-state.ts:12`: `ThreadState`, những gì sống qua nhiều lượt.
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
