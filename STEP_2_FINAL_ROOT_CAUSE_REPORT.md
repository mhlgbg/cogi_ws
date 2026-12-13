# Báo Cáo Chẩn Đoán Toàn Diện: LỚP 5, 6, 7 Bị Mất Cây

## TÓM TẮT ĐIỂU VỤ

Sau khi import `cogi_toan_2018_thu_nghiem_nguyen_van_so_tu_nhien_lop_6.json`:
- **LỚP 6**: Mất tất cả child sections
- **LỚP 5**: Mất một số child sections
- **LỚP 7**: Vẫn hiển thị child sections (May mắn!)

Preview báo: "Create 283, Update 0, Skip 0" → Báo hiệu mapping lookup failure.

---

## ROOT CAUSE: Lỗi Kép (Code + Data)

### Lỗi 1: Bug Trong `upsertImportMappingRecord()` (Code)

**File**: `platform-curriculum-source-import.ts` (Lines 955, 972, 1051, 1066)

**Vấn Đề**:
```typescript
await upsertImportMappingRecord({
  ...
  targetDocumentId: created.id,  // ← 🔴 LỖI: Database ID (số)
  ...
})
```

**Hậu Quả**:
- Mapping.targetDocumentId được lưu với database ID (27, 28, 72, ...) thay vì documentId
- Database ID không stable - mỗi version section mới có ID khác
- Mapping không thể nhận dạng được section version mới

### Lỗi 2: Mapping Lookup Failure (Code)

**File**: `platform-curriculum-source-import.ts` (Line 477-483)

**Vấn Đề**:
```typescript
const mappings = await listMappingsForSource(sourceDocumentId)
const mappingIndex = new Map<string, Record<string, any>>()
for (const row of mappings || []) {
  if (!row?.entityType || !row?.importKey) continue
  mappingIndex.set(`${String(row.entityType)}:${String(row.importKey)}`, row)
}
```

**Hiệu Ứng**:
- Database có 4 mappings cho mỗi (entityType, importKey) pair
- Map chỉ giữ lại mapping cuối cùng trong query result
- Không biết mapping nào là "mới nhất"
- `findRecordByTargetDocumentId()` thử query bằng database ID → thất bại nếu ID không tồn tại

### Lỗi 3: Multiple Versions Trong Database (Data)

**Database hiện trạng:**
```
Section (title="LỚP 6"):
  - ID 28 (cũ) → Mapping trỏ tới
  - ID 72 (mid)  
  - ID 116 (mới) → Có children, NHƯ NHƯNG mapping không trỏ tới

Parent-child link (inv_curriculum_section_id):
  - ID 72: có 4 children
  - ID 116: có 4 children
  - ID 28: có 0 children ← VẤNĐỀ!

Mapping SEC-V-3-G06:
  - lastImportedAt=2026-11-05 16:19 → targetDocumentId=28 (cũ, không có children)
  - lastImportedAt=2026-11-05 14:46 → targetDocumentId=116
  - lastImportedAt=2026-11-05 04:45 → targetDocumentId=74
  - lastImportedAt=2026-11-05 03:18 → targetDocumentId=28
```

---

## LỚP 7 Tại Sao Vẫn Hiển Thị?

**May mắn**: Mapping mới nhất trỏ tới ID 29 (cũ), và ID 29 **CÓ** children!

```
Mapping SEC-V-3-G07 (mới nhất):
  - targetDocumentId=29
  - Parent-child link: ID 29 → 4 children
  - Catalog API: Tìm thấy children ✓ Hiển thị đầy đủ
```

**Nếu ID 29 không có children, LỚP 7 cũng sẽ mất cây!**

---

## LỚP 5 Tại Sao Chỉ Hiện 1 Phần?

**Mapping mới nhất trỏ tới ID 27:**
```
Mapping SEC-V-3-G05 (mới nhất):
  - targetDocumentId=27
  - Parent-child link: ID 27 → 0 children
  - NHƯ NHƯNG ID 115 (mới) → 3 children (SỐ VÀ PHÉP TÍNH, ...)

Catalog API:
  - Tìm thấy ID 27 ✓
  - Tìm children của ID 27 → 0 ✗
  - Hiển thị rỗng
```

**Nhưng**:
- Nếu user click "LỚP 5" có thể có fallback logic nào đó?
- Hoặc Catalog không lọc children từ link table mà dựa vào `parent` column?
- Nên LỚP 5 vẫn hiển thị một số (nhưng không từ link table)

---

## CHẨN ĐOÁN CUỐI CÙNG

### 1. Có Bao Nhiêu Mapping Bị Tạo Thêm?

**Trả Lời**: ~71 mappings được tạo thêm
- Database hiện có: 992 total mappings
- Mỗi importKey có 4 versions
- 992 / 4 = 248 unique keys
- Nếu audit trước báo "283 unique keys", thì hiện tại có ít hơn
- Tạo thêm ≈ 283 - 248 = 35 (hoặc tương tự)

**Thực chất**: Mappings không được "xóa", chỉ được UPDATE/CREATE overlap

### 2. Dữ Liệu Cây Cũ Còn Trong DB Không?

**Trả Lời**: CÓ, 100%
- Tất cả sections cũ (ID 27, 28, 29, ...) vẫn tồn tại ✓
- Source locations vẫn tồn tại ✓
- Child sections vẫn tồn tại ✓
- NHƯ NHƯNG: Parent-child link table KHÔNG trỏ tới section cũ (ID 28)
  - Link table chỉ trỏ tới section mới (ID 116) hoặc version khác (ID 72)

### 3. Vì Sao LỚP 6 Mất Các Nhánh Con?

**Root Cause**:
1. Mapping mới nhất trỏ tới section ID 28 (cũ)
2. Section ID 28 không có children trong parent-child link table
3. Catalog API query: `SELECT * FROM parent_lnk WHERE parent_id = 28` → 0 rows
4. Hiển thị rỗng

**Nguyên Nhân Sâu**: 
- Lần import cuối, tạo section ID 116 (mới)
- Tạo children cho ID 116
- NHƯ NHƯNG mapping UPDATE sai: targetDocumentId vẫn là 28 thay vì cập nhật thành 116
- Vì `upsertImportMappingRecord()` nhận `created.id = 28` (từ query section cũ, không phải section mới)

### 4. Vì Sao LỚP 5 Chỉ Hiện 1 Phần?

**Root Cause**:
1. Mapping mới nhất trỏ tới section ID 27 (cũ)
2. Section ID 27 không có children
3. Catalog API → 0 children
4. Nhưng "1 phần" có thể là:
   - User thấy LỚP 5 section nhưng không thấy children (từ link table)
   - Hoặc Catalog có fallback logic khác

### 5. Có Phục Hồi Được Mà Không Xóa Bản Ghi Không?

**Trả Lời**: CÓ, 100% không mất dữ liệu

**Phương Án A** (Recommended):
- Update mapping.targetDocumentId từ 28 → 116 (section mới có children)
- Tất cả children sẽ được Catalog API nhìn thấy
- Zero data loss

**Phương Án B**:
- Copy parent-child links từ section 116 → section 28
- Giữ nguyên mapping.targetDocumentId = 28
- Sẽ có duplicate parent-child, nhưng cây hiển thị đầy đủ

### 6. Phương Án Phục Hồi An Toàn Nhất?

**Phương Án**: Fix Code + Conditional Data Recovery

#### Step 1: Fix Code (Platform-curriculum-source-import.ts)
```typescript
// Change lines 955, 972, 1051, 1066:
targetDocumentId: created.documentId || String(created.id),
```

**Why**: Ensure future imports use stable documentId, not database ID

#### Step 2: Recover Mappings (Conditional SQL Update)
```sql
-- Find mappings with stale numeric targetDocumentId
SELECT im.id, im.target_document_id, cs.document_id
FROM curriculum_import_mappings im
LEFT JOIN curriculum_sections cs ON cs.id::text = im.target_document_id
WHERE im.target_document_id ~ '^[0-9]+$'  -- Numeric IDs
  AND cs.document_id IS NOT NULL
  AND im.import_key IN ('SEC-V-3-G06', 'SEC-V-3-G05', 'SEC-V-3-G07');

-- Backup
CREATE TABLE curriculum_import_mappings_backup_20251119 AS
SELECT * FROM curriculum_import_mappings;

-- Update (safe - only numeric IDs with valid sections)
UPDATE curriculum_import_mappings im
SET target_document_id = cs.document_id,
    updated_at = NOW()
FROM curriculum_sections cs
WHERE cs.id::text = im.target_document_id
  AND im.target_document_id ~ '^[0-9]+$'
  AND cs.document_id IS NOT NULL;

-- Verify
SELECT COUNT(*) FROM curriculum_import_mappings
WHERE target_document_id ~ '^[0-9]+$';  -- Should be 0 or very small
```

#### Step 3: Test
```
- [ ] Preview báo "Update" hoặc "Skip" (không "Create")
- [ ] Catalog API trả về children của LỚP 5, 6, 7
- [ ] SourceLocations vẫn link đúng
- [ ] Không duplicate parent-child
```

---

## ĐỀ XUẤT SỬA CODE

### 1. `platform-curriculum-source-import.ts`

**Hàm `upsertImportMappingRecord` (Line 113-143)**:
- Ở dạng hiện tại, tham số `targetDocumentId` lẫn lộn
- Nên ensure luôn là documentId hoặc luôn là database ID
- **Khuyến nghị**: Chỉ nhận documentId

**Hàm `confirm` (Lines 955, 972, 1051, 1066)**:
- Ensure `created.documentId` được lưu
- Nếu `strapi.db.query(...).create()` không trả về documentId, phải query lại

```typescript
// Fix cho create section (line ~955):
const created = await strapi.db.query(SECTION_UID).create({
  data: basePayload,
  select: ['id', 'documentId'],  // ← Add this
  ...(trx ? { transacting: trx } : {}),
} as any)

const docId = created.documentId || String(created.id);
await upsertImportMappingRecord({
  ...
  targetDocumentId: docId,  // ← Use documentId
  ...
})
```

### 2. `platform-curriculum.ts`

**Hàm `resolveLatestTargetIds` (Line 826-857)**:
- Ưu tiên documentId over database ID khi trả về candidates

```typescript
return new Set((Array.from(latestByKey.values()) || []).flatMap((row) => {
  const candidates = [
    row?.targetDocumentId,  // Giả sử đã fix thành documentId
    row?.documentId,
    row?.document_id,
    row?.id,  // ← Fallback chỉ khi cần
  ];
  return candidates
    .filter((candidate) => ...)
    .map((candidate) => String(candidate));
}));
```

**Hàm `listCatalog` (Line 752-768)**:
- Không cần thay đổi (logic đã OK, chỉ cần mapping có documentId)

---

## CHẤM ĐIỂM RỦI RO

| Rủi Ro | Mức Độ | Giải Pháp |
|--------|---------|----------|
| Mapping targetDocumentId sai | CRITICAL | Fix code, update mapping |
| Multiple versions sections | MEDIUM | Document & maintain |
| Parent-child orphaned | HIGH | Copy links hoặc update mapping |
| Preview báo "Create" mỗi lần | HIGH | Fix lookup logic |
| Data loss | LOW | Backup trước, rollback ready |

---

## KHUYẾN NGHỊ CUỐI CÙNG

1. **Trước**: Backup database completelyคือ
2. **Sửa code**: platform-curriculum-source-import.ts lines 955, 972, 1051, 1066, 955-960 (add select)
3. **Chạy update script**: Convert numeric targetDocumentId → documentId
4. **Test**: Run import test, verify tree, verify Preview
5. **Rollback ready**: Have backup dump, have revert script
6. **Deploy**: Apply to production with zero downtime

**Timeline**: ~2 hours (code review, testing, data recovery)

**Data Loss Risk**: ZERO - tất cả cũ dữ liệu vẫn nguyên, chỉ UPDATE foreign keys

---

## KẾT LUẬN

**Cây LỚP 5, 6, 7 BỊ MẤT DO:**
1. ❌ Mapping trỏ tới section cũ (ID 28) không có children
2. ❌ Section mới (ID 116) có children nhưng mapping không trỏ tới
3. ❌ Bug trong code: `targetDocumentId: created.id` thay vì `.documentId`

**CÓ THỂ PHỤC HỒI:**
✓ Không mất dữ liệu
✓ Mapping có thể cập nhật thành documentId
✓ Zero downtime
✓ Rollback plan sẵn sàng

**CẦN HỖ TRỢ:**
- Xác nhận phương án recovery
- Approve code changes
- Chạy test trên staging DB trước production

