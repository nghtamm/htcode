# Thiết kế tool cho agent

## Keyword để tìm

tool design, tool description, input_schema, agent-computer interface (ACI), poka-yoke, str_replace, text editor tool, read before edit, unique match

## Giải thích ngắn

### 1. Model nhìn thấy gì ở một tool

Model không đọc được code của tool. Nó chỉ thấy ba thứ: **tên**, **`description`** và **`input_schema`**. Dựa vào đó nó quyết định có gọi tool không và điền tham số thế nào.

Vì vậy ba thứ này chính là "giao diện" của tool, chỉ khác là người dùng nó là model. Bài "Building effective agents" gọi đây là ACI (agent-computer interface) và khuyên đầu tư vào nó như đầu tư vào UI.

### 2. Mô tả tốt nói những gì

Lấy `read_file` làm ví dụ. Mô tả của nó trả lời sẵn các câu model sẽ hỏi:

| Câu hỏi của model           | Mô tả nói                                       |
| --------------------------- | ----------------------------------------------- |
| Đường dẫn tính từ đâu?      | Tương đối với thư mục dự án                     |
| Kết quả trông ra sao?       | Các dòng có đánh số, bắt đầu từ 1               |
| File dài thì sao?           | Đọc tối đa 2000 dòng, dùng `offset` để đọc tiếp |
| Liên quan gì đến tool khác? | Phải đọc trước khi dùng `edit_file`             |

### 3. Làm cho khó dùng sai

Tên gọi là poka-yoke: thiết kế để cách dùng sai không thực hiện được, thay vì chỉ dặn "đừng làm thế". Ví dụ mọi tool file đều từ chối đường dẫn thoát ra ngoài thư mục dự án, kể cả đi vòng qua symlink.

### 4. `edit_file`: thay chuỗi, không áp diff

Để sửa `return a - b;` thành `return a + b;`, model gọi:

```json
{ "path": "src/sum.js", "old_string": "return a - b;", "new_string": "return a + b;" }
```

Cách khác là bắt model viết diff. Nhưng diff cần số dòng và các dòng xung quanh đúng tuyệt đối, model hay sai. Chuỗi chính xác thì hoặc khớp hoặc không, nên lỗi rất rõ ràng. Text editor tool của Anthropic cũng làm theo hướng này (`str_replace`).

**`old_string` phải khớp đúng một lần:**

- Khớp 0 lần: báo không tìm thấy, bảo model đọc lại file và chép cho đúng.
- Khớp 3 lần: báo số lần khớp, bảo model thêm ngữ cảnh xung quanh.

Nếu cứ sửa chỗ khớp đầu tiên, tool có thể ghi nhầm chỗ mà không ai biết.

### 5. Phải đọc trước khi sửa

`edit_file` từ chối nếu file chưa được `read_file` đọc. Không có luật này, model có thể sửa dựa trên nội dung nó **đoán**. Ví dụ nó đoán trúng dòng `return a - b;` và đổi thành `a + b`. Chuỗi khớp đúng một lần nên tool vẫn ghi. Nhưng model chưa thấy phần còn lại của file: có thể đó là hàm `subtract`, và trừ mới là đúng.

Cách làm: `read_file` ghi đường dẫn đã đọc vào tập `readFiles`, `edit_file` kiểm tra tập đó.

### 6. Lỗi phải chỉ cách sửa

Tool báo lỗi qua `isError` kèm hướng dẫn, không ném exception. So sánh:

- Kém: `Edit failed.`
- Tốt: `You must read 'src/sum.js' with read_file before editing it.`

Câu thứ hai cho model biết ngay bước tiếp theo.

### Tóm lại

- Tên, mô tả và schema là toàn bộ những gì model biết về tool.
- Chặn cách dùng sai bằng code, đừng chỉ dặn trong mô tả.
- Thông báo lỗi là chỉ dẫn cho bước tiếp theo.

## Trong code của mình

1. `packages/core/src/tools/types.ts:18`: `Tool`, khuôn chung của mọi tool. Dòng 3 là `ToolContext` (có `readFiles`), dòng 11 là `ToolOutcome` (có `isError`).
2. `packages/core/src/tools/read-file.ts:12`: mô tả ở phần 2. Dòng 66 ghi file vào `readFiles`.
3. `packages/core/src/tools/edit-file.ts:62`: chặn sửa khi chưa đọc. Dòng 67 đến 76 kiểm tra khớp đúng một lần.
4. `packages/core/src/tools/paths.ts:15`: `resolveInsideCwd` chặn đường dẫn ra ngoài dự án. `glob` còn dùng thẳng `relativeInside` (dòng 5).
5. `packages/core/src/tools/registry.ts:21`: `defaultTools`, danh sách sáu tool: `read_file`, `list_files`, `glob`, `grep`, `edit_file`, `bash`. Dòng 10 là `createToolRegistry`, tra tool theo tên.

## Tài liệu gốc

- https://www.anthropic.com/engineering/building-effective-agents
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool

## Câu hỏi tự kiểm tra

1. Vì sao `description` và `input_schema` quan trọng như vậy với tool? Model dựa vào đâu để quyết định gọi tool và điền tham số?
2. `edit_file` thay chuỗi chính xác có lợi gì so với áp diff? Vì sao bắt `old_string` khớp duy nhất?
3. Read-before-edit ngăn loại sai sót nào? Nếu bỏ ràng buộc này, điều gì có thể xảy ra?

## Ngày học / mốc

2026-12-03, M1
