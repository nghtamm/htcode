# htcode

App desktop dựng lại phần lõi của Claude Code (coding agent), làm một mình để học. Tác giả học trong lúc Claude Code viết code, nên hiểu được phần lõi quan trọng hơn chạy được. Thiết kế đầy đủ: `docs/superpowers/specs/2026-12-03-htcode-design.md`.

## Kiến trúc hiện tại

pnpm monorepo, TypeScript, ESM (NodeNext, import có đuôi `.js`).

- `packages/providers`: adapter gọi model (Messages API của Anthropic).
- `packages/core`: lõi agent (vòng lặp, tool, quyền...), CLI `src/cli/main.ts`.
- `docs/learn/`: sổ tay học tập. `.claude/`: hook, agent `reviewer`, skill `teach-concept`.

## Mốc hiện tại: M1 (vòng lặp agent)

Kế hoạch: `docs/superpowers/plans/`. Không làm gì ngoài phạm vi mốc đang chạy.

## Lệnh

- `pnpm test`: chạy toàn bộ test (vitest).
- `pnpm typecheck`: tsc cho từng package.
- `pnpm htcode "<prompt>"`: chạy agent từ CLI.

## Rule

- **Sổ tay học tập**: khi code chạm một concept AI/agent chưa có trong `docs/learn/INDEX.md`, dùng skill `teach-concept` tạo file concept TRƯỚC khi viết code đó. Không áp dụng cho UI và boilerplate. Sau mỗi concept, hỏi tác giả 2-3 câu tự kiểm tra.
- **Không dùng vòng lặp có sẵn**: cấm Tool Runner của Anthropic SDK và `maxSteps`/`stopWhen` của mọi SDK. Tự viết vòng lặp.
- **Phạm vi mốc**: không thêm tính năng ngoài mốc hiện tại. Danh sách phi mục tiêu ở mục 2 của spec (auto-mode, sandbox tự viết, cloud/mobile, marketplace, ToolSearch, LSP, computer use, embeddings, snapshot toàn repo, hơn 3 loại hook, chế độ quyền auto/dontAsk, đa provider trước khi xong lõi).
- **Giới hạn 3 lần**: lặp test-sửa tối đa 3 lần. Nếu lần thứ 3 vẫn gặp lại đúng vấn đề đó, dừng, nghi ngờ cách tiếp cận, ghi các hướng đã thử và tìm hướng khác.
- **Commit**: Claude tự commit, message theo Conventional Commits, có thể kèm thân với các dòng bắt đầu bằng `- `. KHÔNG có dòng `Co-Authored-By`.
- **Không em dash / en dash** trong mọi file, chỉ dùng dấu gạch ngang `-`.
- **Cấu trúc mới**: đề xuất cấu trúc với tác giả trước khi tạo package hoặc thư mục mới.
- Chạy agent `reviewer` trước mỗi commit hoặc cuối mỗi bước lớn.

## Hook (ép buộc, trong `.claude/hooks/`)

Chặn co-author, chặn vòng lặp có sẵn, chặn secret/.env, báo em dash trong `.md`, format + tsc cho `.ts`, nhắc ghi sổ tay khi `Stop`. Exit 2 là chặn, lý do in ra stderr.
