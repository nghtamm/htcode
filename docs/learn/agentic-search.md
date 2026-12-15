# Tìm kiếm kiểu agent (grep/glob)

## Keyword để tìm

agentic search, grep tool, glob tool, ripgrep, embeddings vs grep, RAG, result cap, context budget, symlink escape

## Giải thích ngắn

Để tìm code trong repo, agent không cần vector database hay embeddings. Claude Code dùng cách "agentic search": model tự gọi `glob` (tìm file theo tên) và `grep` (tìm theo nội dung), đọc kết quả rồi gọi `read_file` cho file cần xem. Model tự lặp: thử một pattern, thấy kết quả, thu hẹp hoặc đổi pattern.
Ưu điểm so với embeddings: không cần lập chỉ mục, không bị lỗi thời khi file đổi, kết quả chính xác và giải thích được (khớp đúng dòng nào), không cần dịch vụ ngoài.
Phải giới hạn kết quả: một pattern quá rộng (ví dụ `.`) có thể ra hàng chục nghìn dòng, làm đầy context. Vì vậy `glob` tối đa 500 file, `grep` tối đa 200 dòng, mỗi dòng cắt 300 ký tự, kèm ghi chú cho model biết còn nữa và nên thu hẹp pattern.
Bỏ qua thứ không đáng tìm: `node_modules` và `.git` (trừ khi `path` trỏ thẳng vào đó), file nhị phân (có byte NUL), file quá lớn (trên 1 MB).
An toàn: một symlink trong repo có thể trỏ ra ngoài thư mục dự án. Mọi file ứng viên đều đi qua `resolveInsideCwd` (resolve symlink) và bị bỏ nếu thoát khỏi cwd.

## Trong code của mình

- `packages/core/src/tools/glob.ts`: `listCandidates` (dòng 23, dùng chung với grep), `globTool` (70, `readOnly: true`).
- `packages/core/src/tools/grep.ts`: `runInWorker` (dòng 17, quá 10 giây thì dừng worker), `candidates` (41, `path` là file thì chỉ tìm file đó), `createGrepTool` (63, `readOnly: true`), `grepTool` (146).
- `packages/core/src/tools/grep-worker.ts`: phần so khớp regex chạy trong worker thread, để regex chạy mãi (như `(a+)+$`) không treo cả agent.

## Tài liệu gốc

- https://nodejs.org/api/fs.html#fspromisesglobpattern-options
- https://docs.anthropic.com/en/docs/claude-code/overview

## Câu hỏi tự kiểm tra

1. Vì sao tìm bằng grep/glob rồi đọc file lại đủ dùng cho agent mà không cần embeddings?
2. Vì sao kết quả phải có giới hạn, và ghi chú cuối giúp model làm gì?
3. Một symlink trỏ ra ngoài dự án có thể làm lộ gì nếu không đi qua `resolveInsideCwd`?

## Ngày học / mốc

2026-12-15, M2
