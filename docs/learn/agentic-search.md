# Tìm kiếm kiểu agent (grep/glob)

## Keyword để tìm

agentic search, grep tool, glob tool, ripgrep, embeddings vs grep, RAG, result cap, context budget, symlink escape

## Giải thích ngắn

### 1. Vấn đề

Bạn bảo "sửa hàm tính tổng", nhưng không nói nó ở file nào. Repo có hàng nghìn file, không thể đưa hết cho model đọc. Agent phải tự tìm.

### 2. Cách làm: để model tự tìm

Cho model hai tool, rồi để nó tự lặp:

- `glob`: tìm file theo **tên**, ví dụ `**/*.js`.
- `grep`: tìm theo **nội dung**, ví dụ dòng chứa `function sum`.

Một lần tìm trông như sau:

1. `grep` với `sum`: ra 200 dòng, quá nhiều.
2. `grep` với `function sum`: ra một dòng, `src/sum.js:1: export function sum(a, b) {`.
3. `read_file` với `src/sum.js`: đọc đúng file cần.

Cách này tên là **agentic search**. Claude Code cũng làm như vậy: model thử một pattern, nhìn kết quả, rồi thu hẹp hoặc đổi pattern.

### 3. Vì sao không dùng embeddings

Cách khác là RAG: cắt code thành đoạn, đổi mỗi đoạn thành một dãy số (embedding), lưu vào vector database, rồi tìm đoạn có ý nghĩa gần nhất.

|                   | grep/glob                     | Embeddings                   |
| ----------------- | ----------------------------- | ---------------------------- |
| Chuẩn bị          | Không cần                     | Phải lập chỉ mục trước       |
| Khi file thay đổi | Luôn đọc bản mới nhất         | Chỉ mục cũ đi, phải cập nhật |
| Kết quả           | Khớp chính xác, biết dòng nào | Gần đúng, khó giải thích     |
| Dịch vụ ngoài     | Không cần                     | Thường cần                   |

Model bù cho điểm yếu của grep: nếu `sum` không ra gì, nó tự nghĩ ra `add` hay `total` để thử tiếp.

### 4. Phải giới hạn kết quả

Pattern `.` khớp với mọi dòng, có thể ra hàng chục nghìn dòng và làm đầy context. Vì vậy:

- `glob` trả tối đa 500 file.
- `grep` trả tối đa 200 dòng, mỗi dòng cắt ở 300 ký tự.

Khi bị cắt, cuối kết quả có ghi chú, ví dụ `[more matches not shown, narrow the pattern or path]`. Không có nó, model sẽ tưởng đã thấy hết. Có nó, model biết phải thu hẹp pattern.

### 5. Những thứ bị bỏ qua

- `node_modules` và `.git`, trừ khi `path` trỏ thẳng vào đó.
- File và thư mục bắt đầu bằng dấu chấm (như `.env`), trừ khi được gọi đúng tên.
- Với `grep`: file nhị phân (có byte NUL trong 8192 byte đầu) và file trên 1 MB.

### 6. Hai cái bẫy an toàn

- **Symlink trỏ ra ngoài.** Trong repo có thể có `notes.txt` thật ra trỏ tới `~/.ssh/id_rsa`. Đọc theo nó, `grep` sẽ đưa khóa riêng của bạn cho model. Vì vậy htcode tìm **đường dẫn thật** (sau khi đi hết symlink) và chặn mọi thứ nằm ngoài thư mục dự án, ở hai chỗ: `resolveInsideCwd` kiểm tra `path` mà model đưa vào, `relativeInside` kiểm tra từng file tìm được.
- **Regex chạy mãi.** Một pattern như `(a+)+$` có thể mất hàng giờ trên một dòng dài. `grep` so khớp trong worker thread và dừng worker sau 10 giây, nên agent không bị treo.

### Tóm lại

- Model tự tìm bằng `glob` và `grep`, rồi mới đọc file cần.
- Không cần chỉ mục, nên không bao giờ lỗi thời.
- Kết quả có giới hạn, và phải nói cho model biết khi bị cắt.

## Trong code của mình

1. `packages/core/src/tools/glob.ts:70`: `globTool`. Dòng 23, `listCandidates`, liệt kê file và được `grep` dùng chung.
2. `packages/core/src/tools/glob.ts:48`: bỏ file có đường dẫn thật nằm ngoài dự án.
3. `packages/core/src/tools/grep.ts:63`: `createGrepTool`. Dòng 41, `candidates`: nếu `path` là một file thì chỉ tìm trong file đó.
4. `packages/core/src/tools/grep.ts:17`: `runInWorker` dừng worker khi quá giờ. Dòng 137 thêm ghi chú khi bị cắt.
5. `packages/core/src/tools/grep-worker.ts:39`: `search`, phần so khớp chạy trong worker. Dòng 44 và 45 bỏ file lớn và file nhị phân.

## Tài liệu gốc

- https://nodejs.org/api/fs.html#fspromisesglobpattern-options
- https://docs.anthropic.com/en/docs/claude-code/overview

## Câu hỏi tự kiểm tra

1. Vì sao tìm bằng grep/glob rồi đọc file lại đủ dùng cho agent mà không cần embeddings?
2. Vì sao kết quả phải có giới hạn, và ghi chú cuối giúp model làm gì?
3. Một symlink trỏ ra ngoài dự án có thể làm lộ gì nếu htcode không kiểm tra đường dẫn thật?

## Ngày học / mốc

2026-12-15, M2
