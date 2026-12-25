# Gọi tool song song

## Keyword để tìm

parallel tool calls, multiple tool_use blocks, read-only tool, concurrency, Promise.all, tool_result order, batching

## Giải thích ngắn

### 1. Model có thể gọi nhiều tool một lúc

Trong một câu trả lời, model có thể đưa ra nhiều block `tool_use`. Ví dụ để hiểu lỗi, nó muốn đọc hai file một lượt:

- `toolu_1`: `read_file` với `src/sum.js`
- `toolu_2`: `read_file` với `test/sum.test.js`

Chạy lần lượt cũng đúng, nhưng chậm. Chạy cùng lúc thì chỉ mất thời gian của tool lâu nhất.

### 2. Tool nào chạy chồng lên nhau được

- **Tool chỉ đọc** (`read_file`, `list_files`, `glob`, `grep`) không thay đổi gì. Tool nào xong trước cũng cho cùng kết quả, nên chạy cùng lúc được.
- **Tool ghi** (`edit_file`, `bash`) có thể đổi thứ mà tool khác đang đọc. Nó phải chạy một mình, đúng vị trí của nó.

Ví dụ `read_file` và `edit_file` cùng nhắm vào `sum.js`. Chạy cùng lúc thì không biết model sẽ nhận nội dung trước hay sau khi sửa.

### 3. Cách htcode chia nhóm (batch)

Duyệt các `tool_use` theo thứ tự. Các tool chỉ đọc **đứng liền nhau** vào chung một nhóm, mỗi tool ghi là một nhóm riêng:

```text
[đọc A, đọc B, sửa A, đọc A, chạy test]

nhóm 1: đọc A, đọc B     chạy cùng lúc
nhóm 2: sửa A            chạy một mình
nhóm 3: đọc A
nhóm 4: chạy test        chạy một mình
```

Trong một nhóm, các tool chạy cùng lúc bằng `Promise.all`. Các nhóm chạy lần lượt, nhóm trước xong mới tới nhóm sau.

Vì sao không gộp "đọc A" ở nhóm 3 lên nhóm 1? Vì model đặt nó **sau** lệnh sửa, nên nó cần nội dung đã sửa. Gộp lên thì nó nhận nội dung cũ.

### 4. Kết quả luôn giữ thứ tự

Giả sử `toolu_2` xong trước `toolu_1`. Message gửi lại vẫn xếp `toolu_1` trước, theo thứ tự `tool_use`, vì đó là thứ tự model đã gọi. `Promise.all` cho sẵn điều này: nó trả kết quả theo thứ tự đầu vào, không theo thứ tự hoàn thành.

Các quy tắc cũ vẫn giữ: tất cả kết quả nằm trong **một** message `user`, mỗi `tool_use` đúng một `tool_result`, lỗi thì `is_error: true`. Xem `agent-loop.md`.

### 5. Hai chi tiết để không quên và không vỡ

- Trường `readOnly` là **bắt buộc** khi khai báo tool. Thêm tool mới mà quên khai báo thì typecheck báo lỗi ngay, thay vì âm thầm chạy sai.
- Tool không tồn tại được coi như chỉ đọc, vì nó chỉ trả về một thông báo lỗi.

### Tóm lại

- Đọc thì chạy cùng lúc, ghi thì chạy một mình.
- Chỉ gộp các tool đọc đứng liền nhau, không nhảy qua tool ghi.
- Xong trước hay sau thì kết quả vẫn xếp theo thứ tự model gọi.

## Trong code của mình

1. `packages/core/src/tools/types.ts:21`: trường `readOnly` của `Tool`.
2. `packages/core/src/agent/loop.ts:353`: `batchToolUses` chia nhóm. Dòng 361 coi tool lạ là chỉ đọc.
3. `packages/core/src/agent/loop.ts:252`: chạy lần lượt từng nhóm. Dòng 258 chạy cùng lúc các tool trong nhóm.
4. `packages/core/src/agent/loop.ts:369`: `runTool` biến exception thành kết quả lỗi, để một tool hỏng không kéo theo cả nhóm.
5. `packages/core/src/agent/loop.ts:117`: `safeEmit` bỏ qua lỗi của bên nghe sự kiện, để mọi `tool_use` vẫn có kết quả.

## Tài liệu gốc

- https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls

## Câu hỏi tự kiểm tra

1. Vì sao hai tool đọc có thể chạy song song nhưng `edit_file` thì phải chạy một mình?
2. Nếu `read_a` xong sau `read_b`, `tool_result` nào đứng trước trong message gửi lại model, và vì sao?
3. Với chuỗi `[read, write, read]`, vì sao không gộp hai `read` vào một batch?

## Ngày học / mốc

2026-12-15, M2
