# Công cụ export ngân hàng câu hỏi MSSQL → COGI JSON V1

## Mục tiêu
Xuất dữ liệu câu hỏi trắc nghiệm từ MSSQL (`TracNghiem`) sang định dạng:

- `format: "cogi.question-bank.import.v1"`
- buckets: `subjects`, `knowledgeNodes`, `questions`

Không ghi dữ liệu vào MSSQL/PostgreSQL. Công cụ chỉ chạy truy vấn `SELECT`.

---

## 1) Cài dependency

Mở PowerShell tại thư mục:

```powershell
cd E:\Codes\cogi_ws\cogi-admin\scripts\legacy-mssql-export
npm install
```

---

## 2) Cấu hình MSSQL

Tạo file `.env` từ `.env.example`:

```powershell
Copy-Item .env.example .env
```

Điền mật khẩu `MSSQL_PASSWORD` trong `.env`.

Ví dụ:

```env
MSSQL_SERVER=NDDAN\SQLEXPRESS
MSSQL_DATABASE=TracNghiem
MSSQL_USER=sa
MSSQL_PASSWORD=...
MSSQL_ENCRYPT=false
MSSQL_TRUST_SERVER_CERTIFICATE=true
```

> Không hardcode mật khẩu vào source code.

---

## 3) Kiểm tra kết nối

```powershell
node export-questions.js --check-connection
```

---

## 4) Liệt kê môn học

```powershell
node export-questions.js --list
```

Hiển thị:

- `MaMon`
- `TenMon`
- Tổng số câu hỏi
- Số câu trắc nghiệm
- Số câu tự luận

---

## 5) Xuất thử 20 câu của một môn

```powershell
node export-questions.js --subject TH --limit 20
```

---

## 6) Xuất toàn bộ một môn

```powershell
node export-questions.js --subject TH
```

---

## 7) Xuất nhiều môn

```powershell
node export-questions.js --subjects TH,CBLM013,DLBA013
```

---

## 8) Xuất toàn bộ môn học

```powershell
node export-questions.js --all
```

- Tự đọc toàn bộ môn từ `tn_MonHoc`.
- Xuất theo từng môn vào `output/full-export/`.
- Tạo thêm file tổng hợp `output/full-export/export-summary.json`.
- Nếu một môn lỗi, các môn khác vẫn tiếp tục.

> `--all` không dùng cùng `--limit`.

---

## 9) Tùy chọn trạng thái export

Mặc định `questionStatus = draft`.

```powershell
node export-questions.js --subject TH --status active
```

Giá trị hợp lệ: `draft`, `active`.

---

## 10) File đầu ra

Mỗi môn tạo 3 file tại thư mục `output/`:

- `<MaMon>.json`: file import chính cho COGI V1.
- `<MaMon>-report.json`: thống kê và tổng hợp chất lượng dữ liệu.
- `<MaMon>-errors.csv`: danh sách lỗi theo từng câu hỏi bị loại.

Với `--all`, file nằm tại `output/full-export/` và có thêm:

- `export-summary.json`: tổng hợp toàn trường theo từng môn.

---

## 11) Quy tắc dữ liệu chính

Chỉ export câu trắc nghiệm (`LaTuLuan = 0`).

Câu hỏi bị loại khỏi JSON chính nếu:

- Nội dung rỗng.
- Không có phương án.
- Không có đáp án đúng.
- `single_choice` có nhiều đáp án đúng.
- Độ khó không ánh xạ được.
- Phân loại kiến thức hoặc độ khó tham chiếu chéo môn.

Một số trường hợp vẫn export nhưng có cảnh báo:

- `multiple_choice` chỉ có 1 đáp án đúng.
- Phương án trùng nội dung.

---

## 12) Lỗi thường gặp

1. **`Thiếu MSSQL_* trong môi trường`**
   - Kiểm tra `.env`.

2. **`Kết nối MSSQL thất bại`**
   - Kiểm tra server `NDDAN\SQLEXPRESS`, username/password, SQL Server đang chạy.

3. **`Không tìm thấy môn học`**
   - Kiểm tra mã môn truyền vào `--subject`.

4. **`--limit phải là số nguyên dương`**
   - Truyền lại `--limit` bằng số nguyên > 0.

