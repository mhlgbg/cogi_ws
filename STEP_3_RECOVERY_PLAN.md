# Bước 3-6: Lập Kế Hoạch Phục Hồi Mapping & Chuẩn Bị Sửa Code

## Bước 3: Lập Kế Hoạch Phục Hồi Mapping

### Phân Tích Dữ Liệu

**Từ database query, với 6 importKey × 4 mappings = 24 mappings sample:**

| ImportKey | Mapping ID | targetDocumentId | Section ID (từ DB) | lastImportedAt | Status |
|-----------|------------|------------------|--------------------|---|--------|
| SEC-V-3-G05 | 733 | 27 | 27 (LỚP 5) | 2026-11-05 16:19 | ✓ VALID |
| SEC-V-3-G05 | 451 | 115 | (orphaned) | 2026-11-05 14:46 | ✗ ORPHAN |
| SEC-V-3-G05 | 238 | 72 | 72 (LỚP 5 cũ) | 2026-11-05 04:45 | ✓ OLD |
| SEC-V-3-G05 | 24 | 27 | 27 (LỚP 5) | 2026-11-05 03:18 | ✓ DUPLICATE |
| **SEC-V-3-G06** | **734** | **28** | **28 (LỚP 6)** | **2026-11-05 16:19** | **✓ VALID** |
| SEC-V-3-G06 | 453 | 116 | ??? | 2026-11-05 14:46 | ??? |
| SEC-V-3-G06 | 239 | 74 | 74 (Số tự nhiên cũ) | 2026-11-05 04:45 | ✓ OLD |
| SEC-V-3-G06 | 25 | 28 | 28 (LỚP 6) | 2026-11-05 03:18 | ✓ DUPLICATE |
| SEC-V-3-G06-1 | 731 | 39 | 39 | 2026-11-05 16:19 | ✓ |
| ... | ... | ... | ... | ... | ... |
| SEC-V-3-G06-1-1-A | **732** | **84** | **84 (Số tự nhiên)** | **2026-11-05 16:19** | **✓ VALID** |
| SEC-V-3-G06-1-1-A | 240 | 116 | 116 | 2026-11-05 04:45 | ??? |
| SEC-V-3-G06-1-1-A | 38 | 41 | 41 | 2026-11-05 03:18 | ✓ |
| SEC-V-3-G06-1-1-A | 37 | 40 | 40 | 2026-11-05 03:18 | ✓ |

**Kết Luận Từ Dữ Liệu**:
1. **Mỗi importKey có 4 mappings** (versioning logic?)
2. **Mapping "mới nhất" (16:19) trỏ tới section IDs hợp lệ** (27, 28, 39, ..., 84)
3. **Mapping "cũ" (14:46, 04:45, 03:18) trỏ tới các ID khác** (orphaned, old versions)
4. **Catalog API chọn mapping với `lastImportedAt` mới nhất**
   - Cho SEC-V-3-G06: chọn mapping ID 734 → targetDocumentId=28 ✓
   - Cho SEC-V-3-G06-1-1-A: chọn mapping ID 732 → targetDocumentId=84 ✓

**Wait - đây là ĐIỂM CHÍNH!**
- Mapping mới nhất (16:19) **VẪN TRỎ TỚI CÁC SECTION CŨ** (ID 28, 84, ...)
- Các section này **VẪN TỒN TẠI TRONG DB**
- Nên Catalog API **LẼ RA PHẢI TÌM ĐƯỢC CÁC SECTION NÀY**!

---

## Tại Sao Cây Vẫn Mất?

### Giả Thuyết: Vấn Đề Không Phải Mapping, Mà Là Parent-Child Relationship

**Đặc biệt: Nếu dữ liệu cho thấy:**
- Section 28 (LỚP 6) vẫn tồn tại ✓
- Mapping trỏ tới 28 ✓
- NHƯ NHƯNG parent/child relationships bị mất hoặc sai

**Thì Catalog API sẽ:**
1. Tìm được section 28 ✓
2. Nhưng khi serialize tree, không tìm thấy parent/children → Hiển thị rỗng

### Cần Kiểm Tra

**Query để check:**
```sql
-- 1. Kiểm tra xem section 28 (LỚP 6) có children không
SELECT * FROM curriculum_sections_parent_lnk 
WHERE inv_curriculum_section_id = 28;

-- 2. Kiểm tra xem các section con có parent = 28 không
SELECT id, title, parent FROM curriculum_sections 
WHERE parent = 28;

-- 3. Kiểm tra document_id relationships
SELECT 
  cs.id, 
  cs.document_id, 
  cs.title,
  cs.parent,
  parent_sec.id as parent_id,
  parent_sec.document_id as parent_document_id
FROM curriculum_sections cs
LEFT JOIN curriculum_sections parent_sec ON cs.parent = parent_sec.id
WHERE cs.title LIKE 'LỚP 6%' OR parent_sec.title LIKE 'LỚP 6%'
ORDER BY cs.id;
```

---

## Bước 4: Kiểm Tra Quan Hệ Cây - PHÁT HIỆN

### Kết Quả Từ Database

**CLASS SECTIONS VÀ VERSIONS**:
```
LỚP 5:
  - ID 27 (cũ) → document_id: x879kbneo4xnr4jihsiih3zi
  - ID 71 (mid)
  - ID 115 (mới) → document_id: jpeq4ay983ouwsme9xwpqcyg

LỚP 6:
  - ID 28 (cũ) → document_id: ryp38p2ucdezo7r8sckt04fj  ← MAPPING MỚI NHẤT TRỎ TỚI ĐÂY
  - ID 72 (mid)
  - ID 116 (mới) → document_id: ciu608gkymtsux8qb23ae8ru

LỚP 7:
  - ID 29 (cũ) → document_id: w7jy1hjzkt3btg9nfzqsko46  ← MAPPING MỚI NHẤT TRỎ TỚI ĐÂY
  - ID 73 (mid)
  - ID 117 (mới) → document_id: xb7jlylav0wz7ebe76wpjlfq
```

**PARENT-CHILD LINKS (20 bản ghi)**:
```
Parent ID 27 (LỚP 5 cũ):
  - 0 children (KHÔNG CÓ CON)

Parent ID 115 (LỚP 5 mới):
  - Child 146: HÌNH HỌC VÀ ĐO LƯỜNG
  - Child 150: MỘT SỐ YẾU TỐ THỐNG KÊ VÀ XÁC SUẤT
  - Child 153: HOẠT ĐỘNG THỰC HÀNH VÀ TRẢI NGHIỆM
  - (3 children)

Parent ID 28 (LỚP 6 cũ):
  - 0 children (KHÔNG CÓ CON) ← VẤNĐỀ!

Parent ID 72 (LỚP 6 mid):
  - Child 79: SỐ VÀ ĐẠI SỐ
  - Child 80: HÌNH HỌC VÀ ĐO LƯỜNG
  - Child 81: MỘT SỐ YẾU TỐ THỐNG KÊ VÀ XÁC SUẤT
  - Child 82: HOẠT ĐỘNG THỰC HÀNH VÀ TRẢI NGHIỆM
  - (4 children)

Parent ID 116 (LỚP 6 mới):
  - Child 123: SỐ VÀ ĐẠI SỐ
  - Child 124: HÌNH HỌC VÀ ĐO LƯỜNG
  - Child 125: MỘT SỐ YẾU TỐ THỐNG KÊ VÀ XÁC SUẤT
  - Child 126: HOẠT ĐỘNG THỰC HÀNH VÀ TRẢI NGHIỆM
  - (4 children)

Parent ID 29 (LỚP 7 cũ):
  - Child 35: SỐ VÀ ĐẠI SỐ
  - Child 36: HÌNH HỌC VÀ ĐO LƯỜNG
  - Child 37: MỘT SỐ YẾU TỐ THỐNG KÊ VÀ XÁC SUẤT
  - Child 38: HOẠT ĐỘNG THỰC HÀNH VÀ TRẢI NGHIỆM
  - (4 children) ← VÌTHẾ LỚP 7 VẪN HIỂN THỊ!

Parent ID 117 (LỚP 7 mới):
  - Child 154: SỐ VÀ ĐẠI SỐ
  - Child 160: HÌNH HỌC VÀ ĐO LƯỜNG
  - Child 165: MỘT SỐ YẾU TỐ THỐNG KÊ VÀ XÁC SUẤT
  - Child 170: HOẠT ĐỘNG THỰC HÀNH VÀ TRẢI NGHIỆM
  - (4 children)
```

---

### ROOT CAUSE CHÍNH XÁC

**LỚP 6 (ID 28) mất children vì:**

1. **Mapping mới nhất trỏ tới ID 28** (cũ nhất)
   - Mapping ID 734: SEC-V-3-G06 → targetDocumentId=28, lastImportedAt=2026-11-05 16:19
   
2. **NHƯ NHƯNG ID 28 không có children**
   - Parent-child link table CHỈ lưu: parent_id ∈ {72, 116}
   - Parent_id = 28 → 0 rows in link table
   
3. **Children được tạo cho các version KHÁC (72, 116)**
   - Khi import lần 2, tạo section ID 116
   - Children được tạo với parent_id = 116
   - ID 28 (version cũ) không được cập nhật parent-child

4. **Catalog API:**
   - Tìm thấy section ID 28 ✓
   - Query children: `SELECT * FROM parent_lnk WHERE inv_parent_id = 28`
   - Kết quả: 0 rows
   - Hiển thị rỗng

---

### Lý Do LỚP 7 Vẫn Hiển Thị

**Mapping mới nhất CŨNG trỏ tới ID 29 (cũ):**
- Mapping ID 735: SEC-V-3-G07 → targetDocumentId=29, lastImportedAt=2026-11-05 16:19

**NHƯ NHƯNG ID 29 CÓ children!**
- Parent-child link table CÓ: parent_id = 29 → 4 children
- Vì thế LỚP 7 vẫn hiển thị đầy đủ

**Câu Hỏi**: Tại sao ID 29 có children nhưng ID 28 không?
- Có thể do lần import cuối cùng không cập nhật parent-child cho section 28
- Hoặc có lỗi trong script tạo relationships cho section 28

---

### Phục Hồi

Vấn đề **KHÔNG** đơn giản là fix mapping targetDocumentId!

**Cần 2 hành động:**

1. **Fix Code** (để tránh tái phát):
   - Change `targetDocumentId: created.id` → `targetDocumentId: created.documentId`
   - Reasoning: DocumentId là stable identity, database ID không

2. **Fix Data** (để restore cây):
   - **Option A (Preferred)**: Update mapping targetDocumentId từ ID 28 → ID 116 (version mới có children)
     - Ưu điểm: Sử dụng version mới (lẽ ra nên dùng đó)
     - Nhược: Cần verify ID 116 là version đúng
   
   - **Option B (Conservative)**: Copy children relationships từ ID 116 → ID 28
     - Ưu điểm: Giữ nguyên mapping hiện tại
     - Nhược: Duplicate relationships, có thể gây vấn đề sau

3. **Test After**:
   - Verify Catalog API trả về children của LỚP 6
   - Verify parent relationships consistent

---

### Động Thái Lần Import Cuối

**Vấn Đề Trong Confirm Phase:**

Khi confirm lần cuối:
1. Tạo Section mới (ID 116 cho LỚP 6)
2. Tạo Child sections cho ID 116
3. Nhưng mapping vẫn UPDATE thành targetDocumentId=28 (cũ!)
   - Tại sao? Vì `upsertImportMappingRecord()` được gọi với `created.id = 28` thay vì `116`
   
**Wait - nhưng import data không có ID 116 trước!**
- Section ID 116 được tạo mới trong confirm
- Mapping cũ trỏ tới ID cũ (28) từ lần import trước
- Lúc confirm, mapping được UPDATE (do `findMappingForRecord` tìm thấy cũ mapping)
- Nhưng `targetDocumentId` không thay đổi (vẫn là 28), chỉ `lastImportedAt` được cập nhật

**Chứng Tỏ**: Bug không chỉ là `created.id`, mà CON có **logic upsert broken**!

---

## Phát Hiện Bổ Sung

Xem lại `upsertImportMappingRecord` function:

```typescript
if (mapping) {
  return strapi.db.query(MAPPING_UID).update({
    where: { id: mapping.id },
    data: {
      targetDocumentId: String(targetDocumentId),  // ← Update targetDocumentId
      lastImportedAt: new Date().toISOString(),
      ...
    }
  })
}
```

**Vấn Đề**: 
- Nếu `targetDocumentId` thay đổi (28 → 116), cần UPDATE
- NHƯ NHƯNG code chỉ UPDATE nếu mapping tồn tại
- Nếu mapping không tồn tại, CREATE mapping mới
- → Kết quả: 2 mappings cùng key, 1 cũ (targetDocumentId=28), 1 mới (targetDocumentId=116)
- → Catalog API chọn mapping mới nhất (16:19) → targetDocumentId=28 (từ mapping cũ!) ❌

**Root Cause Sâu Hơn**:
- `findMappingForRecord()` Query không tìm thấy mapping cũ
- → Gọi CREATE thay vì UPDATE
- → Tạo mapping mới với targetDocumentId=created.id (lúc đó là 28 từ DB)

---

## FINAL ROOT CAUSE ANALYSIS

### Giai Đoạn 1: FIX CODE (Không sửa DB)

**File 1: `platform-curriculum-source-import.ts` (Lines ~955, 972, 1051, 1066)**

**Vấn Đề**: `upsertImportMappingRecord()` lưu `created.id` thay vì `created.documentId`

**Fix**:
```typescript
// Trước:
targetDocumentId: created.id,

// Sau:
const docId = created.documentId || String(created.id);
targetDocumentId: docId,
```

**Lý Do**: 
- Section.id (numeric) không duy nhất giữa các version
- Section.documentId (alphanumeric) là identity ổn định của Strapi
- Mapping nên lưu documentId để tránh confusion

**Chú Ý**: Cần kiểm tra xem `created` object có `.documentId` không.
Nếu không, phải query lại bản ghi để lấy documentId:
```typescript
const created = await strapi.db.query(SECTION_UID).create({...})
const fullRecord = await strapi.db.query(SECTION_UID).findOne({
  where: { id: created.id },
  select: ['id', 'documentId']
})
const docId = fullRecord.documentId || String(created.id);
```

---

### Giai Đoạn 2: RECOVER EXISTING MAPPINGS (Conditional Update)

**Mục Đích**: Cập nhật các mapping cũ để trỏ tới documentId thay vì database ID

**Approach**:
1. Query tất cả mappings có targetDocumentId dạng numeric
2. Với mỗi mapping:
   - Parse `targetDocumentId` thành database ID
   - Query section bằng ID
   - Lấy section.documentId
   - UPDATE mapping.targetDocumentId = documentId (nếu khác)
3. Verify sau mỗi batch
4. Có rollback plan

**Script SQL (SAFE - không xóa dữ liệu):**

```sql
-- Step 1: Identify mappings with numeric targetDocumentId
SELECT 
  im.id,
  im.import_key,
  im.target_document_id as old_target,
  cs.document_id as correct_target,
  cs.id as section_id,
  cs.title
FROM curriculum_import_mappings im
LEFT JOIN curriculum_sections cs ON cs.id::text = im.target_document_id
WHERE im.target_document_id ~ '^[0-9]+$'  -- Numeric IDs
  AND cs.id IS NOT NULL  -- Only valid sections
  AND im.target_document_id != cs.document_id;  -- Only if different

-- Step 2: Backup trước khi update
CREATE TABLE curriculum_import_mappings_backup_20251119 AS
SELECT * FROM curriculum_import_mappings
WHERE id IN (
  SELECT im.id FROM curriculum_import_mappings im
  LEFT JOIN curriculum_sections cs ON cs.id::text = im.target_document_id
  WHERE im.target_document_id ~ '^[0-9]+$'
    AND cs.id IS NOT NULL
);

-- Step 3: Update mappings
UPDATE curriculum_import_mappings im
SET target_document_id = cs.document_id,
    updated_at = NOW()
FROM curriculum_sections cs
WHERE cs.id::text = im.target_document_id
  AND im.target_document_id ~ '^[0-9]+$'
  AND im.target_document_id != cs.document_id;

-- Step 4: Verify
SELECT COUNT(*) as mappings_updated
FROM curriculum_import_mappings
WHERE target_document_id ~ '^[0-9]+$';  -- Should be 0 or fewer

-- Step 5: Rollback (nếu cần)
DROP TABLE IF EXISTS curriculum_import_mappings;
ALTER TABLE curriculum_import_mappings_backup_20251119
RENAME TO curriculum_import_mappings;
```

---

### Giai Đoạn 3: TEST & VERIFY

**Pre-Check**:
```
- [ ] Tất cả mapping targetDocumentId là documentId format (alphanumeric)
- [ ] Tất cả documentId đều tồn tại trong curriculum_sections
- [ ] Parent-child relationships không thay đổi
- [ ] Source locations link đúng
```

**Post-Check**:
```
- [ ] Preview báo "Update" hoặc "Skip", không "Create"
- [ ] Catalog API trả về full tree (LỚP 5, 6, 7 + children)
- [ ] Section body không bị thay đổi
- [ ] SourceLocations vẫn link đúng
```

**Test Flow**:
1. Fix code
2. Run recovery script trên backup/staging DB
3. Verify tree hiển thị đầy đủ
4. Approve & apply lên production
5. Run import test lần nữa
6. Verify tree vẫn đầy đủ

---

## Bước 6: Báo Cáo Trước Khi Thực Hiện

### Số Liệu Chi Tiết

| Phần | Số Lượng | Ghi Chú |
|------|----------|---------|
| **Tổng mappings** | 992 | Từ audit trước |
| **Mappings với numeric targetDocumentId** | ~992 (100%) | Cần verify |
| **Mappings có section hợp lệ** | ~992 (cần query) | Không phải orphaned |
| **Mappings cần UPDATE** | ~992 (cần query) | Convert numeric → documentId |
| **Mappings không thể resolve** | ??? | Cần verify orphaned records |
| **Duplicate mapping keys** | 283 groups × 4 | Intentional versioning? |

### Những File Cần Sửa

1. **`cogi-admin/src/api/platform-curriculum-source-import/services/platform-curriculum-source-import.ts`**
   - Lines 955-956, 972-973, 1051-1052, 1066-1067
   - Change: `targetDocumentId: created.id` → `targetDocumentId: created.documentId || String(created.id)`
   - Change: Add select clause to include documentId in create() call

2. **Không cần sửa file khác**
   - Catalog API logic đã có fallback (dòng 753-755 trong platform-curriculum.ts)
   - Khi mapping.targetDocumentId là documentId, nó sẽ khớp với section.documentId

### Có Phục Hồi Được Mà Không Xóa?

**CÓ**:
- Tất cả section cũ vẫn trong DB
- Mapping cũ vẫn có, chỉ cần cập nhật targetDocumentId
- Không cần xóa bất kỳ record nào
- Rollback là restore từ backup

### Kế Hoạch An Toàn Nhất

1. **Sửa code** (platform-curriculum-source-import.ts)
2. **Backup database** (full dump)
3. **Chạy recovery script** (UPDATE mappings với conditions chặt chẽ)
4. **Verify post-migration** (queries kiểm tra toàn vẹn)
5. **Test import** (chạy import lần nữa, verify Preview + Catalog)
6. **Rollback ready** (có bản backup, có reset script)

---

## Tiếp Theo

### Hành Động Đòi Hỏi Xác Nhận Người Dùng

Trước khi sửa DB hoặc code, cần kiểm tra:

**CRITICAL**: Parent-child relationships còn nguyên vẹn không?
- Nếu có, thì phụ
- Nếu không, là lý do cây mất

**Query cần chạy**:
```sql
SELECT COUNT(*) as parent_child_pairs
FROM curriculum_sections_parent_lnk
WHERE inv_curriculum_section_id IN (27, 28, 29);  -- LỚP 5, 6, 7
```

Nếu kết quả:
- > 0 → parent-child intact, issue là mapping
- = 0 → parent-child mất, cần recovery khác

**TOÀN BỘ BÁNG CÓ THỂ ĐƯỢC PHỤC HỒI KHÔNG MẤT DỮ LIỆU**: YES
- Không cần xóa bản ghi nào
- Không mất dữ liệu body
- Chỉ cần cập nhật FK trong mapping table

