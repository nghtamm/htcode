---
name: teach-concept
description: Tạo file concept trong docs/learn/ khi code sắp chạm một concept AI/agent mới (function calling, vòng lặp agent, tool, hook, context...). Dùng TRƯỚC khi viết code cho concept đó.
---

# teach-concept

Dùng khi code sắp chạm một concept AI/agent chưa có trong `docs/learn/INDEX.md`. Không dùng cho UI và boilerplate (Electron, Vite, CSS...).

## Các bước

1. Đọc `docs/learn/INDEX.md`, chắc chắn concept chưa có.
2. Tạo `docs/learn/<concept>.md` (tên kebab-case) đúng khung dưới đây. Giữ ngắn, muốn sâu hơn thì trỏ link gốc. Không dùng em dash / en dash.
3. Thêm một dòng vào bảng `docs/learn/INDEX.md`: STT (tăng dần), Concept, File, Mốc, Ngày.
4. Hỏi tác giả 2-3 câu tự kiểm tra trước khi đi tiếp.
   - Subagent không nói chuyện được với tác giả: vẫn phải viết sẵn 2-3 câu hỏi vào chính file concept (mục "Câu hỏi tự kiểm tra") để tác giả tự trả lời sau.
   - Khi có người ngồi cùng phiên (không phải subagent), hỏi trực tiếp 2-3 câu đó và chờ trả lời rồi mới viết tiếp code.

## Khung file concept

```markdown
# <Tên concept>

## Keyword để tìm

<từ khóa tiếng Anh, cách nhau bằng dấu phẩy>

## Giải thích ngắn

<5-10 dòng tiếng Việt>

## Trong code của mình

<đường dẫn:dòng, cập nhật khi code đã viết xong>

## Tài liệu gốc

<link, ưu tiên tài liệu chính thức>

## Câu hỏi tự kiểm tra

1. ...
2. ...
3. ...

## Ngày học / mốc

<YYYY-MM-DD, M1>
```
