# Tool shell (bash)

## Keyword để tìm

bash tool, shell tool, subprocess, timeout, process group, SIGKILL, output truncation, spill file, environment variables, secret leakage

## Giải thích ngắn

Shell tool cho model chạy lệnh tùy ý (build, test, git...): rất mạnh nhưng cũng là tool nguy hiểm nhất, nên cần vài lớp bảo vệ.
Timeout: lệnh có thể treo mãi (server, `sleep`, chờ input), nên luôn có timeout (mặc định 120 giây, tối đa 600 giây). Hết giờ thì kill, trả lỗi, vòng lặp agent không bị kẹt.
Process group: `bash -c` có thể sinh ra con cháu (`sleep 100 &`). Chỉ kill bash thì con cháu sống tiếp và giữ pipe stdout mở, khiến tool chờ mãi. Vì vậy chạy với `detached: true` (tiến trình mới có group riêng) rồi `kill(-pid, SIGKILL)` để giết cả group, cả khi lệnh thoát bình thường lẫn khi timeout.
Giới hạn output: output quá dài làm đầy context. Quá 30000 ký tự thì ghi bản đầy đủ ra file `.htcode/tool-output/...`, chỉ trả đầu (5000) và cuối (15000) kèm đường dẫn để model đọc tiếp bằng `read_file`.
Không rò rỉ bí mật: lệnh do model sinh ra có thể chạy `env` rồi in ra. Child không được thừa hưởng biến `ANTHROPIC_*` (API key) từ tiến trình cha. Việc xóa biến này chỉ tránh lộ key một cách vô tình qua env: lệnh vẫn đọc được file (ví dụ `../.env`) hoặc env của tiến trình cha qua `ps` trên macOS; ranh giới thật sự là sandbox ở M5.

## Trong code của mình

- `packages/core/src/tools/bash.ts`: `buildEnv` (dòng 18), `killGroup` (27), `killAllBashGroups` (40, gọi khi Ctrl-C), `formatOutput` (44, ghi file lỗi thì vẫn trả đầu và cuối kèm lý do), `spill` (60), `bashTool` (70, `readOnly: false`).

## Tài liệu gốc

- https://nodejs.org/api/child_process.html#optionsdetached
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/bash-tool

## Câu hỏi tự kiểm tra

1. Vì sao chỉ kill tiến trình `bash` là chưa đủ khi lệnh có `sleep 100 &`?
2. Vì sao phải xóa biến `ANTHROPIC_*` khỏi môi trường của child?
3. Vì sao output dài được ghi ra file thay vì cắt bỏ hẳn phần giữa?

## Ngày học / mốc

2026-12-15, M2
