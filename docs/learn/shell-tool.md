# Tool shell (bash)

## Keyword để tìm

bash tool, shell tool, subprocess, timeout, process group, SIGKILL, output truncation, spill file, environment variables, secret leakage

## Giải thích ngắn

### 1. Vì sao cần tool này

Tool `bash` cho model chạy lệnh tùy ý: `npm test`, `git diff`, build... Nhờ nó, sau khi sửa `sum.js` model tự chạy test để biết mình sửa đúng chưa.

Nó mạnh nhất và cũng nguy hiểm nhất, vì ta không biết trước model sẽ chạy lệnh gì. htcode có bốn lớp bảo vệ dưới đây.

### 2. Timeout: lệnh có thể không bao giờ xong

Model chạy `npm start`. Đó là server, nó chạy mãi, và vòng lặp agent đứng chờ mãi theo.

Vì vậy mọi lệnh đều có hạn giờ: mặc định 120 giây, model có thể xin tối đa 600 giây. Hết giờ thì giết lệnh và trả lỗi, để model biết mà thử cách khác.

### 3. Process group: giết cả họ, không chỉ giết cha

Xét lệnh:

```bash
sleep 100 &
```

`bash` sinh ra tiến trình con `sleep` chạy nền, rồi kết thúc. Nếu chỉ giết `bash`:

- `sleep` vẫn sống.
- `sleep` vẫn giữ đầu ghi của stdout, nên phía htcode không thấy stdout đóng và chờ tiếp.

Cách làm: chạy lệnh với `detached: true`, để `bash` và mọi con cháu nằm trong một **process group** riêng. Rồi `kill(-pid, SIGKILL)`: dấu trừ nghĩa là giết cả group.

htcode giết group cả khi hết giờ lẫn khi lệnh kết thúc bình thường, để không sót tiến trình chạy nền.

### 4. Output quá dài: ghi ra file

`npm test` của một dự án lớn có thể in hàng trăm nghìn ký tự. Đưa hết cho model thì đầy context và tốn tiền.

Khi output quá 30000 ký tự:

- Bản đầy đủ được ghi vào `.htcode/tool-output/`.
- Model chỉ nhận 5000 ký tự đầu, 15000 ký tự cuối và đường dẫn tới file.

"Đầy đủ" cũng có giới hạn: output chạm 10 triệu ký tự thì lệnh bị giết, phần sau không được lưu.

Vì sao không cắt bỏ hẳn phần giữa? Vì dòng lỗi quan trọng có thể nằm ở đó. Có file thì model dùng `read_file` đọc tiếp đúng đoạn cần. Phần cuối được giữ nhiều hơn vì các lệnh thường in tổng kết và lỗi ở cuối.

Nếu không ghi được file, model vẫn nhận phần đầu, phần cuối và lý do.

### 5. Không để lộ API key

Tiến trình con thường thừa hưởng mọi biến môi trường của cha. Model chỉ cần chạy `env` là API key hiện ra trong output, rồi đi vào lịch sử và log.

Vì vậy htcode xóa mọi biến `ANTHROPIC_*` trước khi chạy lệnh.

Lớp này **chỉ chống lộ vô tình**. Lệnh vẫn có thể đọc file như `../.env`, hoặc xem môi trường của tiến trình cha qua `ps` trên macOS. Ranh giới thật sự là sandbox, sẽ làm ở M5.

### Tóm lại

- Lệnh nào cũng có hạn giờ.
- Giết cả process group, không chỉ giết `bash`.
- Output dài thì ghi ra file, đưa model phần đầu và phần cuối.
- Không đưa API key cho tiến trình con.

## Trong code của mình

Tất cả nằm trong `packages/core/src/tools/bash.ts`:

1. `packages/core/src/tools/bash.ts:71`: `bashTool`, `readOnly: false`. Dòng 119 chạy lệnh với `detached: true`.
2. `packages/core/src/tools/bash.ts:163`: hẹn giờ timeout. Dòng 189 dọn tiến trình chạy nền khi lệnh kết thúc bình thường.
3. `packages/core/src/tools/bash.ts:28`: `killGroup`. Dòng 41, `killAllBashGroups`, được gọi khi bấm Ctrl-C.
4. `packages/core/src/tools/bash.ts:45`: `formatOutput` cắt output dài. Dòng 61, `spill`, ghi bản đầy đủ ra file.
5. `packages/core/src/tools/bash.ts:19`: `buildEnv` xóa các biến `ANTHROPIC_*`.

## Tài liệu gốc

- https://nodejs.org/api/child_process.html#optionsdetached
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/bash-tool

## Câu hỏi tự kiểm tra

1. Vì sao chỉ kill tiến trình `bash` là chưa đủ khi lệnh có `sleep 100 &`?
2. Vì sao phải xóa biến `ANTHROPIC_*` khỏi môi trường của child?
3. Vì sao output dài được ghi ra file thay vì cắt bỏ hẳn phần giữa?

## Ngày học / mốc

2026-12-15, M2
