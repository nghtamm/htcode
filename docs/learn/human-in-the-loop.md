# Người duyệt trong vòng lặp (human-in-the-loop)

## Keyword để tìm

human-in-the-loop, approval, permission prompt, decline, deny by default, fail closed, requestApproval, AbortSignal, tool_result is_error

## Giải thích ngắn

### 1. Human-in-the-loop là gì

Model muốn chạy `rm -rf build`. Có thể đúng, có thể nó nhầm thư mục. Human-in-the-loop nghĩa là: trước khi làm việc có thể gây hại, vòng lặp **dừng lại hỏi người dùng**.

Trong htcode, vòng lặp hỏi qua một hàm được truyền vào, tên là `requestApproval(call, signal)`. Vòng lặp không cần biết ai trả lời: người gõ `y` ở terminal, nút bấm trên UI, hay một đoạn test.

### 2. Tool nào phải hỏi

| Trường hợp                                                                      | Có hỏi không             |
| ------------------------------------------------------------------------------- | ------------------------ |
| Tool ghi (`readOnly: false`): `edit_file`, `bash`                               | Có                       |
| Tool chỉ đọc: `read_file`, `grep`...                                            | Không                    |
| Tool không tồn tại                                                              | Không, nó chỉ trả về lỗi |
| Không truyền `requestApproval` (CLI, hoặc server với `approvalPolicy: "never"`) | Không hỏi gì             |

Hỏi cả những việc vô hại thì người dùng sẽ quen tay bấm "đồng ý" mà không đọc.

### 3. Từ chối là một kết quả, không phải lỗi hệ thống

Bạn từ chối `rm -rf build` với lý do "chỉ xóa file log". Model nhận được:

```json
{
  "type": "tool_result",
  "tool_use_id": "toolu_1",
  "is_error": true,
  "content": "Declined by the user. Reason: chỉ xóa file log"
}
```

Vòng lặp chạy tiếp. Model đọc lời từ chối và đổi hướng, ví dụ đề nghị `rm build/*.log`.

Nếu từ chối là exception thì cả lượt sẽ dừng, `tool_use` không có `tool_result`, và model không biết vì sao.

### 4. Không chắc thì coi là "không"

Nguyên tắc này tên là **fail closed**: khi có trục trặc, chọn phía an toàn. Chỉ có `decision` đúng bằng `"accept"` mới cho tool chạy. Mọi thứ khác là từ chối:

- `{ decision: "yes" }`, `undefined`, `null`
- hàm ném lỗi hoặc promise bị reject
- câu trả lời có getter ném lỗi khi đọc

Nếu làm ngược lại, "không phải decline thì cho chạy", một lỗi gõ nhầm ở UI sẽ thành quyền chạy lệnh.

`reason` chỉ được dùng khi từ chối. Trống hoặc không phải chuỗi thì bỏ qua.

### 5. Người dùng bấm dừng trong lúc đang hỏi

Hàm hỏi có thể không bao giờ trả lời, ví dụ UI đã đóng. Vì vậy vòng lặp chờ **hai thứ cùng lúc**: câu trả lời và tín hiệu dừng (xem `cancellation.md`). Cái nào đến trước thì dùng.

Khi bị dừng, lần gọi đó nhận `Not executed: interrupted by the user`, với status `interrupted`.

Ba chi tiết nhỏ nhưng quan trọng:

- **Kiểm tra signal lần nữa sau khi chờ.** "accept" có thể đến đúng lúc bạn bấm dừng. Lệnh dừng thắng, tool không chạy.
- **Gỡ listener khi chờ xong**, để chúng không dồn lại qua nhiều lần hỏi.
- **Bắt cả lỗi đến muộn.** Hàm hỏi có thể reject sau khi ta đã thôi chờ. Không bắt thì Node báo unhandled rejection.

### 6. Hỏi thì phải cho thấy đúng thứ sẽ chạy

- Script `examples/drive-agent.mjs` in **toàn bộ** input, không cắt bớt: phần bị cắt có thể là phần nguy hiểm.
- Ký tự vô hình được in thành mã, vì chúng có thể làm terminal hiện khác với lệnh thật.
- Hàm hỏi nhận một **bản sao** của input, nên nó không thể đổi thứ sẽ chạy.

M5 sẽ thêm permission mode và luật theo mẫu, ví dụ "luôn cho `npm test`". Chúng sẽ cắm vào chính `requestApproval`.

### Tóm lại

- Chỉ hỏi với tool có thể thay đổi thứ gì đó.
- Từ chối là một `tool_result`, vòng lặp vẫn chạy tiếp.
- Chỉ đúng `"accept"` mới là đồng ý, và lệnh dừng luôn thắng.

## Trong code của mình

1. `packages/core/src/agent/loop.ts:73`: kiểu `RequestApprovalFn`. Dòng 95 là chỗ truyền nó vào `runAgent`.
2. `packages/core/src/agent/loop.ts:265`: điều kiện để hỏi (có hàm hỏi, tool có tồn tại, không phải chỉ đọc).
3. `packages/core/src/agent/loop.ts:318`: `approve`. Dòng 335 đưa bản sao input, dòng 338 chỉ nhận `"accept"`, dòng 342 bắt mọi lỗi, dòng 344 chờ hai thứ cùng lúc, dòng 348 gỡ listener.
4. `packages/core/src/agent/loop.ts:269`: kiểm tra signal lần nữa trước khi chạy. Dòng 276 biến lời từ chối thành kết quả lỗi.
5. `examples/drive-agent.mjs:165`: phía người dùng: in input, hỏi `y/N`. Chỉ `y` hoặc `yes` là đồng ý, stdin đóng là từ chối.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use
- https://code.claude.com/docs/en/permissions

## Câu hỏi tự kiểm tra

1. Vì sao từ chối là `tool_result` có `is_error` chứ không phải ngoại lệ?
2. Callback trả `{ decision: "yes" }` thì chuyện gì xảy ra, và vì sao?
3. "accept" đến cùng lúc với abort: vì sao phải kiểm tra `signal.aborted` lần nữa?

## Ngày học / mốc

2026-12-21, M3
