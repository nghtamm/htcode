# Thiết kế tool cho agent

## Keyword để tìm

tool design, tool description, input_schema, agent-computer interface (ACI), poka-yoke, str_replace, text editor tool, read before edit, unique match

## Giải thích ngắn

Model chỉ "thấy" tên, `description` và `input_schema` của tool, nên đó là toàn bộ giao diện của nó. Đặt tên rõ nghĩa, mô tả ngắn nhưng nói đủ: tham số là gì, đường dẫn tương đối với đâu, khi nào dùng và lỗi thường gặp. Bài "Building effective agents" gọi đây là ACI và khuyên đầu tư vào nó như đầu tư vào UI.
Nên thiết kế để khó dùng sai (poka-yoke): ví dụ bắt dùng đường dẫn tương đối trong thư mục dự án, từ chối đường dẫn thoát ra ngoài.
`edit_file` thay một chuỗi chính xác (`old_string` thành `new_string`) thay vì áp diff. Diff cần số dòng và ngữ cảnh đúng tuyệt đối, model hay sai; chuỗi chính xác thì hoặc khớp hoặc không, lỗi rõ ràng. Cùng hướng với text editor tool `str_replace` của Anthropic.
Bắt `old_string` khớp duy nhất: nếu khớp 0 lần hoặc nhiều hơn 1 lần thì trả lỗi kèm số lần khớp, để model bổ sung ngữ cảnh thay vì ghi nhầm chỗ.
Read-before-edit: phải `read_file` trước khi `edit_file`, để model sửa dựa trên nội dung thật chứ không đoán. Code lưu tập đường dẫn đã đọc (`readFiles`) và chặn edit nếu chưa đọc.
Lỗi của tool trả về qua `isError` kèm thông báo hướng dẫn cách sửa, không ném exception.

## Trong code của mình

- `packages/core/src/tools/types.ts:3-19`: `ToolContext`, `ToolOutcome`, `Tool`.
- `packages/core/src/tools/paths.ts:15-23`: `resolveInsideCwd` (dùng `relativeInside` ở dòng 5, glob cũng dùng hàm này).
- `packages/core/src/tools/read-file.ts:8`, `list-files.ts:7`, `edit-file.ts:16`, `glob.ts:70`, `grep.ts:63`, `bash.ts:70` (sáu tool); `registry.ts:10-23` (`createToolRegistry`, `defaultTools`).

## Tài liệu gốc

- https://www.anthropic.com/engineering/building-effective-agents
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool

## Câu hỏi tự kiểm tra

1. Vì sao `description` và `input_schema` quan trọng như vậy với tool? Model dựa vào đâu để quyết định gọi tool và điền tham số?
2. `edit_file` thay chuỗi chính xác có lợi gì so với áp diff? Vì sao bắt `old_string` khớp duy nhất?
3. Read-before-edit ngăn loại sai sót nào? Nếu bỏ ràng buộc này, điều gì có thể xảy ra?

## Ngày học / mốc

2026-12-03, M1
