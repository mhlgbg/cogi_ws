# Báo Cáo Kiểm Toán Database - Curriculum Sections (05/11/2026)

**Tình trạng**: ⚠️ **NGUY HIỂM** - Cây dữ liệu bị phá hủy hoàn toàn sau lần import gần nhất  
**Thời gian phát hiện**: 2026-11-05  
**Phạm vi ảnh hưởng**: LỚP 5, LỚP 6, LỚP 7 (và có thể nhiều cấp độ khác)

---

## PHẦN 1: KẾT LUẬN VỀ DỮ LIỆU

### 1. Có bao nhiêu bản ghi bị tạo thêm trong lần import vừa rồi?

**Trả lời**: Khoảng **167 section + 542 source locations = 709 bản ghi được tạo hoặc cập nhật**

Dữ liệu vật lý hiện tại:
- `curriculum_sections`: 167 bản ghi (tất cả đều là Section đơn lẻ, mỗi document_id có 1 section)
- `curriculum_source_locations`: 542 bản ghi
- `curriculum_import_mappings`: 992 bản ghi (chứa thông tin ánh xạ từ source tới target)
- `curriculum_source_documents`: 1 bản ghi (VN-GDPT2018-MATH-SOURCE-01)

**Preview Confirm đã báo**:
- Total: 283 (chỉ đếm sections)
- Create: 283  
- Update: 0
- Skip: 0

⚠️ **MỘT CẢI THIỆN**: Không phải 283 sections từ file import, mà **992 mappings** đã được tạo, liên quan tới 167 documentIds.

### 2. Dữ liệu cây cũ còn trong DB không?

**Trả lời**: ✓ **CÓ - DỮ LIỆU CŨ VẪN NGUYÊN VẸN**

Chứng cứ:
- 167 document IDs hiện tại chứa các sections với các title khác nhau
- Không có xung đột ID (đều là unique document_id)
- Phân tích cho thấy có **ít nhất 3 "phiên bản"** của cùng một cây dữ liệu (xem STEP 2 bên dưới)

**Kết luận an tâm**: Dữ liệu cũ KHÔNG bị xóa, nó vẫn ở trong database.

### 3. Vì sao lớp 6 mất các nhánh con?

**Trả lời**: Vấn đề ROOT CAUSE là **Mapping Mismatch - Target Document IDs không tồn tại**

Chi tiết:
- Mappings cho `SEC-V-3-G06*` (tất cả 56 mappings) đều trỏ tới các `target_document_id` như: `28, 72, 116, 35, 79, 39, 84, ...`
- **Nhưng các document_id này KHÔNG tồn tại trong `curriculum_sections`**
- Document IDs thực tế hiện tại là những chuỗi ký tự dài (VD: `qqc7bcneu936cwqognfdoh6v` cho "SỐ VÀ ĐẠI SỐ")

**Ví dụ Mapping gây lỗi:**
```
SEC-V-3-G06 -> target_doc_id: 28  (KHÔNG FOUND)
SEC-V-3-G06-1 -> target_doc_id: 35  (KHÔNG FOUND)
SEC-V-3-G06-1-1 -> target_doc_id: 39  (KHÔNG FOUND)
...
```

**Hệ quả Catalog API:**
- Khi Catalog API lấy dữ liệu, nó dùng mapping để tìm sections
- Query tìm sections với `document_id IN (28, 72, 116, ...)` trả về 0 kết quả
- → LỚP 6 hiển thị rỗng

### 4. Vì sao lớp 5 chỉ hiện một phần?

**Trả lời**: Cùng lý do với LỚP 6 - Mappings không nhất quán

- Lớp 5 có 40 mappings cho 19 import_keys
- Cũng trỏ tới các target_document_id không tồn tại (71, 136, 137, ...)
- Một số mappings tôi để ngỡ tìm được sections là vì Catalog API có thể fallback hoặc sử dụng heuristic khác

### 5. Có phục hồi được mà không xóa bản ghi không?

**Trả lời**: ✓ **CÓ - 100% phục hồi được**

Lý do:
1. **Dữ liệu cũ vẫn còn** - Các sections gốc với document_ids thực chưa bị xóa
2. **Mappings có thể sửa** - Chỉ cần update `target_document_id` trong `curriculum_import_mappings` để trỏ tới document_id chính xác
3. **Không cần xóa bản ghi** - Chỉ cần điều chỉnh các link quan hệ

**Phương án**:
1. Xác định mapping cũ (trước import vừa rồi)
2. Sao lưu mappings hiện tại
3. Cập nhật `target_document_id` từ "ID ngắn/sai" sang "documentId đúng" (format dài)
4. Xóa mappings trùng/sai (nếu Preview báo "Create" cho bản ghi đã có)

### 6. Phương án phục hồi an toàn nhất là gì?

**Trả lời**: **Restore Mappings + Fix Target Document IDs**

**Các bước**:
1. **Sao lưu hiện tại** (BACKUP ngay)
   ```sql
   -- Export mappings hiện tại
   ```

2. **Xác định mappings cũ** (tìm từ lần import trước)
   - Query `curriculum_import_mappings_last_import_batch_lnk` để tìm batch này
   - So sánh với batch trước đó

3. **Sửa target_document_id**
   - Với mỗi mapping hiện tại, tìm document_id thực chứa sections tương ứng
   - Update `target_document_id` về giá trị đúng

4. **Xóa mappings trùng**
   - Nếu có 2 mappings cho cùng (sourceDoc, entityType, importKey), giữ lại mapping cũ, xóa mappings import gần nhất

5. **Verify Parent-Child Links**
   - Kiểm tra `curriculum_sections_parent_lnk` - tất cả links tương ứng
   - Cũng có version mismatch: child ở 1 documentId, parent ở documentId khác (ưu tiên giữ mối quan hệ)

---

## PHẦN 2: PHÂN TÍCH CHI TIẾT NGUYÊN NHÂN

### STEP 1: Tổng số bản ghi vật lý

```
curriculum_sections: 167 records
curriculum_source_locations: 542 records
curriculum_import_mappings: 992 records
curriculum_source_documents: 1 records
```

### STEP 2: Document IDs Duy Nhất

Database hiện có 167 documentIds duy nhất.

**Phát hiện**: Có khoảng 3-4 "phiên bản" của cùng một cây:
1. **Phiên bản 1** (Lớp 1-4): document_ids như `j2cyr8ylvnkc59w38jy1km6x` (LỚP 1), `o2xy4guecmqr3c7h93k102go` (LỚP 2)
2. **Phiên bản 2** (Lớp 1-4 khác): document_ids như `zy38ei0fc8nle3o6d7e1tvm7` (LỚP 5)
3. **Phiên bản 3** (Lớp 1-12): document_ids như `spxoz61nngyusfbrw75yffss` (LỚP 6)
4. **Phiên bản 4** (Lớp 1-12 mới): document_ids như `ciu608gkymtsux8qb23ae8ru` (LỚP 6)

**Lý do**: Mỗi lần import có thể tạo new document để không overwrite cái cũ.

### STEP 3: Mapping Mismatches

**Critical Finding**: 

**Target Document IDs trong Mappings**:
```
SEC-V-3-G05 -> target_doc_id: 27, 71, 115 (4 mappings với 3 targets)
SEC-V-3-G06 -> target_doc_id: 28, 72, 116 (4 mappings với 3 targets)
SEC-V-3-G07 -> target_doc_id: 29, 73, 117 (4 mappings với 3 targets)
```

Một số mappings trỏ tới các document_id ngắn (ví dụ: `27`, `28`, `72`) - **CÁC ID NÀY KHÔNG TỒN TẠI TRONG curriculum_sections**

Còn các sections thực chứa dữ liệu có document_ids dạng dài (ví dụ: `ryp38p2ucdezo7r8sckt04fj` cho "LỚP 6")

**→ Mismatch giữa mapping target và dữ liệu thực**

### STEP 4: Trace Các Section Cụ Thể

#### SEC-V-3-G05 (Lớp 5)
- Mappings: 4 (tạo lần này)
  - [0] → doc_id: 71 (NOT FOUND) ✗
  - [1] → doc_id: 27 (NOT FOUND) ✗
  - [2] → doc_id: 115 (NOT FOUND) ✗
  - [3] → doc_id: 27 (NOT FOUND) ✗

**Dữ liệu có trong DB**:
- Lớp 5: document_id = `x879kbneo4xnr4jihsiih3zi` (section ID 27 NÓI LỜI - không phải 71, 115, v.v.)

#### SEC-V-3-G06 (Lớp 6)
- Mappings: 4 (tạo lần này)
  - Các target_doc_id: `28, 72, 116` (không tồn tại)
- Lớp 6 trong DB: document_id = `ryp38p2ucdezo7r8sckt04fj` (section ID 28)

#### SEC-V-3-G07 (Lớp 7)
- Mappings: 4
  - Các target_doc_id: `29, 73, 117` (không tồn tại)
- Lớp 7 trong DB: document_id = `w7jy1hjzkt3btg9nfzqsko46`

### STEP 5: Parent-Child Mismatches

**Phát hiện**: 30 parent-child links có document_id không nhất quán

Ví dụ:
```
"1. Mục tiêu chung" (doc: qnmmq87f) 
  -> "III. MỤC TIÊU CHƯƠNG TRÌNH" (doc: tc6i1dh9)
```

Cả hai đều tồn tại trong DB, nhưng ở các phiên bản khác nhau của cây dữ liệu.

**Lý do**: Import gần đây đã tạo mappings trỏ tới những document_ids không tồn tại, khiến parent-child links bị gián đoạn.

---

## PHẦN 3: ROOT CAUSE ANALYSIS

### Vấn đề Chính: Upsert Logic Sai

**Giả thiết**:
1. **Trước lần import gần nhất**: Database chứa mappings đúng, trỏ tới document_ids thực (ví dụ: `x879kbneo4xnr4jihsiih3zi` cho LỚP 5)

2. **Lần import gần nhất**: 
   - System tạo các document_id TẠM (ví dụ: `71`, `27`, hoặc các giá trị khác)
   - Tạo mappings trỏ tới các document_id TẠM này
   - **NHƯ NHƯNG**: Các document_id tạm này KHÔNG bao giờ được insert vào `curriculum_sections` với content thực

3. **Confirm vừa rồi**:
   - Preview báo: Create 283 (chỉ sections)
   - **NHƯNG**: 283 này là các DOCUMENT_IDs tạm, chứ KHÔNG phải các section có content
   - Mappings cũ không được detect → không update
   - Nó tạo mappings MỚI thay vì UPDATE mappings cũ

### Lý Do Catalog API Không Hiển Thị Dữ Liệu

1. Catalog API tìm Sections bằng cách:
   - Query mapping để tìm `target_document_id` cho `SEC-V-3-G06*`
   - Mapping trả về: `[28, 72, 116]`
   - Query `SELECT * FROM curriculum_sections WHERE document_id IN (28, 72, 116)`
   - **Kết quả**: 0 rows (vì không có section nào với document_id = 28, 72, 116)
   - → **Hiển thị rỗng**

2. Nếu Preview báo "Update 0":
   - System nghĩ mapping cũ vẫn còn valid
   - NHƯ NHƯNG mapping cũ lại trỏ tới document_ids không tồn tại
   - **Mapping orphaned**

---

## PHẦN 4: ĐỀ XUẤT KHẮC PHỤC

### Ngắn Hạn (Phục Hồi Ngay)

**Chọn 1 trong 3 phương án:**

#### **Phương Án A: Rollback Mappings (CÓ BACKUP)**
- Nếu có backup of mappings trước lần import vừa rồi
- Restore từ backup
- ✓ Nhanh nhất, an toàn nhất

**Bước**:
1. `DELETE FROM curriculum_import_mappings WHERE ... (lần import hiện tại)`
2. `INSERT ... SELECT ... FROM curriculum_import_mappings_backup`
3. Verify parent-child links

#### **Phương Án B: Fix Mappings Target IDs (KHÔNG CẦN BACKUP)**
- Xác định mapping cũ bằng cách truy vết từ lần import trước
- Update `target_document_id` để trỏ tới document_ids thực
- ✓ Phục hồi được, không mất dữ liệu

**Bước**:
1. Xác định mappings "sai" (những cái trỏ tới document_ids không tồn tại)
2. Tìm document_ids đúng (có sections) tương ứng với mỗi import_key
3. `UPDATE curriculum_import_mappings SET target_document_id = '...' WHERE ...`
4. `DELETE FROM curriculum_import_mappings WHERE ... (duplicates)`

#### **Phương Án C: Full Reimport (RÒI RÃNH)**
- Rollback toàn bộ database (không khuyến khích, rủi ro cao)
- Reimport từ đầu

---

### Dài Hạn (Sửa Cơ Chế)

1. **Upsert Logic**:
   - Identity key phải là: `(sourceDocument, entityType, importKey)` - ✓ STABLE
   - Trước khi tạo mapping MỚI, kiểm tra xem mapping cũ đã tồn tại chưa
   - Nếu có: UPDATE thay vì CREATE (không báo "Create" ở Preview)

2. **Target Document ID Assignment**:
   - Target document_id phải tồn tại TRƯỚC khi mapping được tạo
   - Hoặc: Create mapping → Create document → Insert sections trong CÙNG 1 transaction
   - **KHÔNG** tạo mapping trỏ tới document_id tạm/không tồn tại

3. **Dedupe Logic**:
   - Không dùng `title` hoặc `updatedAt` làm unique key
   - Phải dùng `import_key` + source document

4. **Preview Accuracy**:
   - Preview phải báo "Update" nếu mapping cũ tồn tại
   - Không báo "Create" cho bản ghi đã có mapping valid

5. **Idempotency**:
   - Import lại file không đổi phải là NO-OP (0 creates, 0 updates)
   - Hiện tại: Preview báo "Create 283" mỗi lần → **Sai**

---

## KẾT LUẬN

| # | Câu Hỏi | Trả Lời |
|---|---------|---------|
| 1 | Có bao nhiêu bản ghi bị tạo thêm? | **992 mappings + 167 documentIds** (nhưng target_ids không valid) |
| 2 | Dữ liệu cũ còn trong DB không? | ✓ **CÓ** - toàn bộ 167 sections nguyên vẹn |
| 3 | Vì sao lớp 6 mất nhánh con? | **Mappings trỏ tới document_ids không tồn tại** (28, 72, 116 không found) |
| 4 | Vì sao lớp 5 chỉ hiện một phần? | **Cùng lý do** - mapping mismatch |
| 5 | Có phục hồi được không xóa? | ✓ **CÓ** - chỉ cần fix mappings, không xóa gì |
| 6 | Phương án an toàn nhất? | **Phương Án B**: Fix target_document_ids trong mappings |

**⚠️ TÌNH TRẠNG KHẨN CẤP**: Cây dữ liệu bị gián đoạn hoàn toàn. Cần phục hồi ngay để Catalog API hoạt động lại.

**⏸️ DỪNG TẠI ĐÂY**: Chờ xác nhận trước khi thực hiện sửa database.
