# Streaming (SSE)

## Keyword để tìm

streaming, server-sent events, SSE, message_start, content_block_start, content_block_delta, text_delta, input_json_delta, content_block_stop, message_delta, message_stop, finalMessage, eager_input_streaming

## Giải thích ngắn

### 1. Streaming là gì

Model viết câu trả lời từng chút một. Có hai cách nhận:

- **Không streaming**: chờ model viết xong hết rồi nhận một cục JSON. Trong lúc chờ, màn hình trống.
- **Streaming**: gửi request với `stream: true`. Model viết tới đâu, API gửi tới đó, nên chữ hiện dần.

API gửi các mẩu qua một kết nối HTTP mở liên tục. Cách gửi này tên là SSE (server-sent events). Mỗi mẩu là một **sự kiện**.

### 2. Một câu trả lời gồm nhiều block

Một câu trả lời của model là một danh sách **block**. Ví dụ khi sửa `sum.js`, model trả về hai block:

- block 0, loại `text`: "Lỗi nằm ở sum.js"
- block 1, loại `tool_use`: gọi `edit_file` với input `{"path":"src/sum.js", ...}`

Nếu model có suy nghĩ thì còn block loại `thinking`, thường đứng đầu.

### 3. Các sự kiện, theo thứ tự

Câu trả lời trên được gửi về như sau (đã rút gọn):

| #   | Sự kiện                                    | Nội dung                                 | Nghĩa là                                |
| --- | ------------------------------------------ | ---------------------------------------- | --------------------------------------- |
| 1   | `message_start`                            | số token input: 1700                     | Bắt đầu. Đã biết input tốn bao nhiêu    |
| 2   | `content_block_start`                      | block 0, `text`                          | Mở block chữ                            |
| 3   | `content_block_delta` (`text_delta`)       | `Lỗi nằm `                               | Một mẩu chữ                             |
| 4   | `content_block_delta` (`text_delta`)       | `ở sum.js`                               | Mẩu chữ tiếp theo                       |
| 5   | `content_block_stop`                       | block 0                                  | Đóng block chữ                          |
| 6   | `content_block_start`                      | block 1, `tool_use`, `edit_file`         | Mở block gọi tool                       |
| 7   | `content_block_delta` (`input_json_delta`) | `{"path":"src/su`                        | Một mẩu input của tool, JSON còn dở     |
| 8   | `content_block_delta` (`input_json_delta`) | `m.js", ... }`                           | Mẩu còn lại                             |
| 9   | `content_block_stop`                       | block 1                                  | Đóng block gọi tool                     |
| 10  | `message_delta`                            | `stop_reason: tool_use`, số token output | Lý do dừng và số token output cuối cùng |
| 11  | `message_stop`                             |                                          | Hết                                     |

Cách nhớ: **mở message, rồi từng block (mở, các mẩu, đóng), rồi lý do dừng, rồi hết**. `delta` nghĩa là "một mẩu mới".

Giữa chừng có thể gặp thêm `ping` (giữ kết nối, bỏ qua được) và `error` (API báo lỗi). Block `thinking` cũng đến theo từng mẩu, với `thinking_delta` và `signature_delta`.

### 4. Chữ thì in ngay, tool thì phải đợi

- **Chữ**: mẩu 3 là `Lỗi nằm `, đọc được luôn nên in luôn.
- **Tool**: mẩu 7 là `{"path":"src/su`, JSON bị cắt ngang. Chưa parse được, cũng chưa biết sửa file nào.
- **Lý do dừng**: phải tới mẩu 10 mới biết model dừng để gọi tool (`tool_use`), hay dừng vì lý do khác, ví dụ hết số token cho phép (`max_tokens`).

Vì vậy có người gom hộ: hàm `finalMessage()` của SDK ghép mọi mẩu thành một message đầy đủ. Vòng lặp agent đợi message đó, nối nó vào lịch sử nguyên vẹn, rồi mới chạy tool.

Trong htcode, 11 sự kiện trên được rút còn 3 loại, vì vòng lặp chỉ cần chừng đó:

1. `message_start`: model nào, bao nhiêu token input.
2. `text_delta`: một mẩu chữ để in.
3. `message`: message đầy đủ, đến cuối cùng và đúng một lần.

### 5. Đứt giữa chừng thì sao

Giả sử mạng đứt sau mẩu 7. htcode làm bốn việc:

1. **Không chạy tool.** Message chưa đủ nên `sum.js` không bị sửa.
2. **Không lưu phần dở vào lịch sử.** Nó chưa phải một câu trả lời hoàn chỉnh.
3. **Không tự gửi lại.** Màn hình đã có chữ "Lỗi nằm ở sum.js". Gửi lại thì model viết lại từ đầu: chữ bị in lặp và tốn tiền thêm lần nữa.
4. **Cộng số token đã biết, rồi báo lỗi.**

Về tiền ở bước 4: ta mới nhận `message_start` nên chỉ biết token input. Số token output cuối cùng nằm ở mẩu 10, chưa kịp đến, nhưng phần model đã viết vẫn bị tính tiền. Vì vậy lượt này được đánh dấu `incomplete`, nghĩa là chi phí thật có thể **cao hơn** số hiển thị.

Nếu chính bạn bấm dừng thì htcode cũng làm như trên, chỉ khác hai điểm: không báo lỗi, và nối thêm dòng `[The user interrupted this turn.]` vào lịch sử. Xem `cancellation.md`.

### 6. Vì sao tắt `eager_input_streaming`

Bình thường API giữ mỗi cặp key và value của input lại đến khi model viết xong cặp đó, rồi mới gửi. Khi gửi, API vẫn cắt nó thành nhiều mẩu như mẩu 7 và 8, nên phía nhận vẫn phải ghép. Tùy chọn này chỉ đổi **lúc nào** mẩu được gửi: bật lên thì input được gửi ngay khi model đang viết, không đợi đủ cặp. htcode để tắt vì:

- **An toàn**: input có thể bị cụt mà không ai báo. Ví dụ `new_string` thiếu mất nửa sau, rồi vẫn được ghi vào file.
- **Không có lợi**: đằng nào ta cũng đợi message đầy đủ mới chạy tool.

### Tóm lại

- Streaming để người dùng thấy chữ sớm, không phải để chạy tool sớm.
- Token input biết từ đầu (`message_start`), lý do dừng và token output biết ở gần cuối (`message_delta`).
- Đứt giữa chừng: không chạy, không lưu, không gửi lại, chi phí hiển thị có thể thấp hơn thực tế.

## Trong code của mình

Đi theo đường của một mẩu chữ, từ API ra màn hình:

1. `packages/providers/src/anthropic/client.ts:32`: gửi request và nhận sự kiện từ SDK. Dòng 34 đến 38 chỉ giữ `message_start` và `text_delta`, dòng 40 lấy message đầy đủ bằng `finalMessage()`.
2. `packages/providers/src/provider.ts:3`: `ModelStreamEvent`, ba loại sự kiện ở phần 4.
3. `packages/core/src/agent/loop.ts:182`: vòng lặp đọc từng sự kiện. Dòng 197 chuyển mẩu chữ ra ngoài, dòng 198 giữ message đầy đủ, dòng 216 nối nó vào lịch sử.
4. `packages/core/src/agent/loop.ts:201`: chỗ xử lý khi đứt giữa chừng. Dòng 205 cộng token đã biết với `incomplete`, dòng 208 ném lỗi ra ngoài.
5. `packages/core/src/cli/print.ts:36`: `createEventPrinter` in từng mẩu chữ, không xuống dòng cho tới khi hết block.
6. `examples/drive-agent.mjs:203`: script ngoài cũng in từng mẩu, nhận qua `item/delta`.

## Tài liệu gốc

- https://platform.claude.com/docs/en/build-with-claude/streaming
- https://platform.claude.com/docs/en/api/messages-streaming

## Câu hỏi tự kiểm tra

1. Vì sao vòng lặp vẫn phải chờ message đầy đủ mới chạy tool, dù chữ đã hiện ra từng phần?
2. Mạng đứt ngay sau mẩu 7: `sum.js` có bị sửa không? Vì sao không tự gửi lại request?
3. Vì sao chi phí hiển thị của lượt bị đứt có thể thấp hơn thực tế?

## Ngày học / mốc

2026-12-21, M3
