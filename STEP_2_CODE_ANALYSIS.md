# Bước 2: Xác Định Nguyên Nhân Code

## 1. File Import Service
**File**: `cogi-admin/src/api/platform-curriculum-source-import/services/platform-curriculum-source-import.ts`

### Vấn Đề Gốc Rễ

**Hàm `upsertImportMappingRecord` (Line 113-143)**:
```typescript
async function upsertImportMappingRecord({
  sourceDocumentId,
  entityType,
  importKey,
  targetDocumentId,        // ← Nhận vào
  lastImportBatch,
  sourceHash,
  trx = null,
}:{...}) {
  const normalizedKey = normalizeKey(importKey)
  if (!normalizedKey || !targetDocumentId) return null

  const mapping = await findMappingForRecord(sourceDocumentId, entityType, normalizedKey)
  const payload = {
    sourceDocument: sourceDocumentId,
    entityType,
    importKey: normalizedKey,
    targetDocumentId: String(targetDocumentId),  // ← LƯU THÀNH STRING
    lastImportBatch,
    sourceHash,
    lastImportedAt: new Date().toISOString(),
  }

  if (mapping) {
    return strapi.db.query(MAPPING_UID).update({...})  // ← UPDATE
  }
  return strapi.db.query(MAPPING_UID).create({...})   // ← CREATE
}
```

### Nơi Gọi 1: Create Section (Line 955-956)
```typescript
if (action === 'create') {
  const created = await strapi.db.query(SECTION_UID).create({
    data: basePayload,
    ...(trx ? { transacting: trx } : {}),
  } as any)
  
  resolvedSectionIds.set(normalizeKey(item.importKey), Number(created.id))
  
  await upsertImportMappingRecord({
    sourceDocumentId: sourceDocument.id,
    entityType: 'section',
    importKey: item.importKey,
    targetDocumentId: created.id,  // ← 🔴 LỖI: Lưu database ID, không phải documentId
    lastImportBatch: batchRecord.id,
    sourceHash: computeHash({...}),
    trx,
  })
}
```

### Nơi Gọi 2: Update Section (Line 972-973)
```typescript
if (action === 'update' && existingTargetId) {
  const updated = await strapi.db.query(SECTION_UID).update({
    where: { id: existingTargetId },
    data: basePayload,
    ...(trx ? { transacting: trx } : {}),
  } as any)
  
  await upsertImportMappingRecord({
    sourceDocumentId: sourceDocument.id,
    entityType: 'section',
    importKey: item.importKey,
    targetDocumentId: Number(updated.id || existingTargetId),  // ← 🔴 LỖI: Database ID
    lastImportBatch: batchRecord.id,
    sourceHash: computeHash({...}),
    trx,
  })
}
```

### Nơi Gọi 3: Create Location (Line 1051-1052)
```typescript
const created = await strapi.db.query(LOCATION_UID).create({...})
await upsertImportMappingRecord({
  sourceDocumentId: sourceDocument.id,
  entityType: 'source-location',
  importKey: item.importKey,
  targetDocumentId: created.id,  // ← 🔴 LỖI: Database ID
  ...
})
```

### Nơi Gọi 4: Update Location (Line 1066-1067)
```typescript
await upsertImportMappingRecord({
  sourceDocumentId: sourceDocument.id,
  entityType: 'source-location',
  importKey: item.importKey,
  targetDocumentId: item.targetRecord.id,  // ← 🔴 LỖI: Database ID
  ...
})
```

## 2. Nguyên Nhân Lỗi

### Lỗi Cơ Bản: Database ID vs DocumentId
- **Database ID** (ví dụ: `28`, `39`, `72`): Là `id` cột trong bảng Strapi, auto-increment, không duy nhất giữa các bản ghi cùng logic
- **DocumentId** (ví dụ: `ryp38p2ucdezo7r8sckt04fj`): Là định danh duy nhất của 1 bản ghi Strapi (mỗi lần cập nhật, nó được tạo mới)

### Hậu Quả

**Lần import 1**:
- Tạo Section ID 28 (LỚP 6)
- Mapping lưu: `targetDocumentId = 28`
- ✓ Catalog API tìm được: `section.id = 28`

**Lần import 2** (lần vừa rồi):
- Tạo Section ID 116 (LỚP 6 mới)
- Mapping lưu: `targetDocumentId = 116` (CREATE mới)
- Mapping cũ vẫn lưu: `targetDocumentId = 28` (CREATE hoặc không UPDATE)
- Catalog API tìm kiếm theo bản ghi mới, nhưng:
  - Section ID 28 cũ vẫn còn
  - Mapping trỏ tới ID 116 (bản ghi mới)
  - **NHƯ NHƯNG**: Section ID 116 có thể không tồn tại hoặc không có dữ liệu

## 3. File Catalog Service

**File**: `cogi-admin/src/api/platform-curriculum/services/platform-curriculum.ts`

### Hàm `resolveLatestTargetIds` (Line 894-920)
```typescript
function resolveLatestTargetIds(rows: Record<string, any>[] = [], entityType: 'section' | 'source-location') {
  const latestByKey = new Map<string, Record<string, any>>();

  for (const row of rows) {
    const nextEntityType = toText(row?.entityType ?? row?.entity_type ?? '');
    if (nextEntityType !== entityType) continue;

    const sourceDocumentId = normalizeRelationId(row?.sourceDocument ?? ...);
    const importKey = toText(row?.importKey ?? row?.import_key ?? '');
    if (!sourceDocumentId || !importKey) continue;

    const key = `${sourceDocumentId}::${importKey}`;
    const current = latestByKey.get(key);
    const candidateTime = toText(row?.lastImportedAt ?? row?.updatedAt ?? ...);
    const currentTime = toText(current?.lastImportedAt ?? ...);

    // ← Chọn mapping có time mới nhất
    if (!current || candidateTime.localeCompare(currentTime) > 0) {
      latestByKey.set(key, row);
    }
  }

  return new Set((Array.from(latestByKey.values()) || []).flatMap((row) => {
    const candidates = [
      row?.targetDocumentId,  // ← 🔴 LỖI: Lấy database ID từ mapping
      row?.target_document_id,
      row?.targetId,
      row?.id,
      row?.documentId,
      row?.document_id,
    ];
    return candidates
      .filter((candidate) => candidate !== null && candidate !== undefined && candidate !== '')
      .map((candidate) => String(candidate));
  }));
}
```

### Hàm `listCatalog` (Line 752-768)
```typescript
const latestSectionTargetIds = resolveLatestTargetIds(importMappings || [], 'section');

const filteredSections = (sections || []).filter((section) => {
  if (!latestSectionTargetIds.size) return true;
  const identifiers = new Set([
    String(section?.id ?? ''),           // Database ID
    String(section?.documentId ?? ''),   // DocumentId
    String(section?.document_id ?? ''),
  ].filter(Boolean));
  return Array.from(identifiers).some((value) => latestSectionTargetIds.has(value));
});
```

**Vấn đề**: 
- `latestSectionTargetIds` chứa giá trị từ `mapping.targetDocumentId` = database ID
- `section.id` là database ID
- **Nhưng**: Mỗi lần import, một section mới được tạo với ID mới → Mapping cũ trỏ tới ID cũ → **Tìm không thấy section mới**

## 4. Chi Tiết Luồng Lỗi

```
TRƯỚC LẦN IMPORT CUỐI:
  Section (ID=28): LỚP 6 (cũ)
  Mapping: SEC-V-3-G06 → targetDocumentId=28
  Catalog API: tìm section với ID=28 ✓

LẦN IMPORT CUỐI:
  CONFIRM → Tạo Section mới (ID=116): LỚP 6
  upsertImportMappingRecord({ targetDocumentId: 116 })
  
  TẠI ĐÂY: 
    - mapping cũ (targetDocumentId=28) có còn không?
    - mapping mới (targetDocumentId=116) được CREATE hay UPDATE?
  
  Catalog API: Query latestSectionTargetIds
    → latestByKey: {sourceDocId|section|SEC-V-3-G06 → mapping}
    → Chọn mapping có updatedAt mới nhất
    → Trả về targetDocumentId = 116
  
  Filter sections:
    - Section ID=28 (cũ): identifiers={28}, kiểm tra 28 ∈ {116}? → FALSE → Bỏ qua
    - Section ID=116 (mới): identifiers={116}, kiểm tra 116 ∈ {116}? → TRUE... 
      NHƯNG ID=116 KHÔNG TỒN TẠI (hoặc không phải bản ghi section)
    → Hiển thị rỗng
```

## 5. Vì Sao Preview Báo "Create 283"?

### `previewPackage` Function (không liên quan trực tiếp)
- Preview chỉ scan dữ liệu từ file import
- Báo số lượng actions dự kiến (create/update/skip)
- **KHÔNG kiểm tra mapping hiện tại** để detect update

### Code Missing Logic
```typescript
// ← THIẾU: Detect existing mapping để báo UPDATE
const existingMapping = await findMappingForRecord(
  sourceDocument.id, 
  item.entityType, 
  item.importKey
);

if (existingMapping) {
  item.action = 'update';  // ← Nên báo UPDATE, không phải CREATE
} else {
  item.action = 'create';
}
```

## 6. Hợp Đồng Định Danh

### Hiện Tại (SAI):
- **Import Service**: Lưu `targetDocumentId = Section.id` (database ID)
- **Catalog Service**: Tìm `targetDocumentId` = database ID
- **Khớp**: ✓ (nhưng sai khi section cũ bị thay thế)

### Nên Là (ĐÚNG):
- **Import Service**: Lưu `targetDocumentId = Section.documentId` (Strapi doc ID - duy nhất, ổn định)
- **Catalog Service**: Tìm `targetDocumentId` = section.documentId
- **Khớp**: ✓ (không phụ thuộc vào auto-increment ID)

---

## Tóm Tắt

| Thành Phần | Vấn Đề | Hậu Quả |
|-----------|---------|---------|
| `upsertImportMappingRecord` | Lưu database ID thay vì documentId | Mapping trỏ tới ID cũ/sai |
| Preview logic | Không detect mapping hiện tại | Báo "Create" thay vì "Update" |
| Catalog filter | Tìm section bằng database ID | Tìm không thấy section mới |
| Section creation | Không trả về documentId | Mapping không có documentId để lưu |

---

## Sửa Cần Thiết

### File 1: `platform-curriculum-source-import.ts`

**Fix 1: Lưu documentId thay vì ID**
```typescript
// Dòng ~955, 972, 1051, 1066
// Trước:
targetDocumentId: created.id,

// Sau:
targetDocumentId: created.documentId || String(created.id),
```

**Fix 2: Add documentId khi tạo section**
```typescript
// Dòng ~955 (confirm → create section)
const created = await strapi.db.query(SECTION_UID).create({
  data: basePayload,
  ...(trx ? { transacting: trx } : {}),
})

// Cần lấy created.documentId hoặc return full record
// Thêm select/populate:
const created = await strapi.db.query(SECTION_UID).create({
  data: basePayload,
  select: ['id', 'documentId'],  // ← Thêm dòng này
  ...(trx ? { transacting: trx } : {}),
})
```

### File 2: `platform-curriculum.ts`

**Fix 3: Tìm section bằng documentId**
```typescript
// Dòng ~753 (filteredSections filter)
// Trước:
const identifiers = new Set([
  String(section?.id ?? ''),
  String(section?.documentId ?? ''),
  String(section?.document_id ?? ''),
].filter(Boolean));

// Sau (ưu tiên documentId):
const identifiers = new Set([
  String(section?.documentId ?? section?.document_id ?? ''),  // ← Ưu tiên
  String(section?.id ?? ''),
].filter(Boolean));
```

---

## 7. Vấn Đề Preview: Tại Sao "Create 283"?

### Luồng Preview (Line 477-537)

**Step 1**: Load mappings từ DB
```typescript
const mappings = await listMappingsForSource(sourceDocumentId)  // ← ALL mappings
const mappingIndex = new Map<string, Record<string, any>>()
for (const row of mappings || []) {
  if (!row?.entityType || !row?.importKey) continue
  mappingIndex.set(`${String(row.entityType)}:${String(row.importKey)}`, row)  // ← Cập nhật tuần tự
}
```

**Problem**: 
- `listMappingsForSource` trả về **tất cả** 4 mapping cho mỗi key (không sắp xếp)
- Vòng lặp cập nhật map tuần tự → **mapping cuối cùng trong kết quả query sẽ được giữ**
- Không biết mapping cuối cùng đó là cái mới nhất hay cái cũ nhất

**Step 2**: Tìm existing mapping
```typescript
const mapping = mappingIndex.get(`section:${importKey}`)
const targetRecord = mapping ? await findRecordByTargetDocumentId(SECTION_UID, mapping.targetDocumentId) : null
```

**Problem**:
- Nếu `findRecordByTargetDocumentId` không tìm thấy bản ghi (vì targetDocumentId là số không tồn tại hoặc không hợp lệ)
- `targetRecord = null`
- Mã tiếp tục coi đây là "create" mới

**Step 3**: Quyết định action
```typescript
if (mapping && targetRecord) {
  // ← UPDATE hoặc SKIP
} else if (!mapping) {
  // ← CREATE (không có mapping)
} else {
  // ← CREATE (có mapping nhưng targetRecord không tồn tại)
}
```

### Lý Do Báo "Create 283"

**Scenario**:
1. DB có 283 mappings (71.5 lần 4 = 286, gần 283 → ~283 mapping keys)
2. Preview load tất cả mappings
3. Với mỗi importKey:
   - Lấy mapping từ mappingIndex (có thể là cái cũ hoặc cái mới)
   - Gọi `findRecordByTargetDocumentId(SECTION_UID, 28)` hoặc `(116)` tùy từng trường hợp
   - Nếu ID 28 **vẫn tồn tại** trong DB → targetRecord = 28 → báo UPDATE/SKIP ✓
   - Nếu ID 116 **không tồn tại** (chưa tạo, hoặc mapping chưa được confirm) → targetRecord = null → báo CREATE ✗

**Kết luận**: 
- Nếu **tất cả** targetDocumentId từ mappings được `findRecordByTargetDocumentId` trả về `null`
- → Preview sẽ báo "Create 283" cho tất cả
- Đây là lý do vì sao mỗi lần Preview, nó báo "Create 283, Update 0, Skip 0"

---

## 8. Chuỗi Sự Kiện Chi Tiết

```
TRƯỚC IMPORT (Cây đầy đủ):
  DB:
    Section ID=28: LỚP 6
    Section ID=29: CHỦ ĐỀ 1 (parent=28)
    Section ID=30: CHỦ ĐỀ 2 (parent=28)
  
  Mapping (old):
    SEC-V-3-G06 → targetDocumentId=28 ← ✓ Tồn tại

LẦN 1: PREVIEW (chỉ đọc file, không DB)
  ✓ Tìm mapping SEC-V-3-G06 trong DB → mappingIndex có
  ✓ findRecordByTargetDocumentId(28) → ID=28 tồn tại
  → targetRecord = {id: 28}
  → body không thay đổi → action = 'skip'
  → Preview báo: Skip 283

LẦN 2: CONFIRM (thực hiện import)
  → Nhận preview token
  → Tạo section ID=116 (Section mới - "Số tự nhiên")
  → upsertImportMappingRecord({targetDocumentId: 116})
    → findMappingForRecord(SEC-V-3-G06) → (có mapping cũ)
    → UPDATE mapping: targetDocumentId = 116 (mới)
    
  DB sau Confirm:
    Section ID=28 (cũ): LỚP 6 - vẫn tồn tại
    Section ID=116 (mới): LỚP 6 - được tạo mới
    
    Mapping:
      - Cũ (hoặc bị update): SEC-V-3-G06 → targetDocumentId=116 ← MỚI
      - Cũ: SEC-V-3-G06 → targetDocumentId=28 ← CŨ (chưa xóa)

LẦN 3: CATALOG API gọi listCatalog
  → resolveLatestTargetIds(mappings, 'section')
  → Với mỗi key: chọn mapping có updatedAt mới nhất
    → Lấy mapping: SEC-V-3-G06 → targetDocumentId=116 ← MỚI
  → Trả về {116}
  
  → filter sections: 
    - Section ID=28: check {28} ∩ {116} = ∅ → LOẠI
    - Section ID=116: check {116} ∩ {116} = {116} → GIỮ ✓
      → NHƯ NHƯNG: ID=116 không có dữ liệu (hoặc chưa được populate)

LẦN 4: PREVIEW lần 2 (user import lại file không đổi)
  → Load mappings từ DB
    - SEC-V-3-G06 → targetDocumentId=116 (mới)
    - SEC-V-3-G06 → targetDocumentId=28 (cũ)
    - ... (các mapping khác)
  
  → mappingIndex.set(`section:SEC-V-3-G06`, ???)
    → Tùy thuộc vào thứ tự query → có thể lấy cái nào
  
  → findRecordByTargetDocumentId(116)?
    - Nếu query trả về ID=116 không tồn tại hoặc không được populate đúng
    → targetRecord = null
    → action = 'create'
    → Preview báo "Create 283"

→ LOOP LẠI BƯỚC 2
```

---

## Preview: Trước/Sau Sửa

```
TRƯỚC:
  Preview: "Create 283, Update 0, Skip 0"
  Lý do: targetRecordId không tìm thấy hoặc mapping không match
  Catalog: Rỗng hoặc hiển thị bản ghi sai (ID không tồn tại)

SAU FIX:
  Preview: "Create 0, Update 283, Skip 0" (đúng)
  Lý do: mapping được tìm thấy, targetRecord tồn tại
  Catalog: ✓ Hiển thị đầy đủ cây LỚP 5,6,7 (với ID/documentId đúng)
```

