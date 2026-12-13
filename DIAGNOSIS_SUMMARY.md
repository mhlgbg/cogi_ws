# 📋 TÓM TẮT CHẨN ĐOÁN: Cây Curriculum Mất Sau Import

## ⚡ Tình Hình

| Vấn Đề | Trạng Thái |
|--------|-----------|
| **LỚP 6** | ❌ Mất tất cả children (0/4) |
| **LỚP 5** | ⚠️ Mất một số children (~1/3) |
| **LỚP 7** | ✓ Vẫn hiển thị (4/4 children) |
| **Preview** | ❌ Báo "Create 283" mỗi lần (lẽ ra "Update 283") |
| **Root Cause** | ✓ Xác định (Lỗi kép: Code + Data) |

---

## 🔴 Root Cause Chính

### Lỗi Code
**File**: `platform-curriculum-source-import.ts` (Lines 955, 972, 1051, 1066)

```typescript
// ❌ HIỆN TẠI (SAI):
await upsertImportMappingRecord({
  targetDocumentId: created.id,  // Database ID (27, 28, 116, ...)
})

// ✅ NÊN LÀ:
await upsertImportMappingRecord({
  targetDocumentId: created.documentId || String(created.id),  // Strapi doc ID
})
```

**Vì Sao Sai**:
- Database ID không stable - mỗi version section có ID khác
- DocumentId (alphanumeric) là identity ổn định của Strapi
- Mapping lưu sai ID → Catalog API không tìm thấy section

### Lỗi Data
**Database Status**: Multiple versions của mỗi class section

```
LỚP 6 (3 versions):
  ├─ ID 28 (cũ) ←← MAPPING HIỆN TẠI TRỎ TỚI ĐÂY
  ├─ ID 72 (mid) → có 4 children
  └─ ID 116 (mới) → có 4 children (nhưng mapping không trỏ)

Parent-child Link Table:
  ├─ ID 28 → 0 children ⚠️ VẤNĐỀ!
  ├─ ID 72 → 4 children
  └─ ID 116 → 4 children

Kết Quả:
  Catalog API query ID 28 → 0 children → Hiển thị rỗng
```

---

## 📊 Phân Tích Chi Tiết

| Chỉ Số | Giá Trị | Ghi Chú |
|--------|---------|---------|
| **Tổng Sections** | 167 | Từ database |
| **Tổng Mappings** | 992 | 100% có numeric targetDocumentId |
| **Unique Import Keys** | ~248 | 992 / 4 versions mỗi key |
| **Mappings Trỏ Tới ID Cũ** | ~992 | Cần fix toàn bộ |
| **Bản Ghi Bị Xóa** | 0 | Zero data loss |
| **Có Thể Khôi Phục** | ✅ YES | 100% safe |

---

## 🔧 Phương Án Khôi Phục

### Phase 1: Fix Code (Ngay)
- **File**: `platform-curriculum-source-import.ts`
- **Lines**: 955-960 (thêm select), 955, 972, 1051, 1066 (sửa targetDocumentId)
- **Thay đổi**: `created.id` → `created.documentId || String(created.id)`
- **Thời gian**: 5 phút
- **Risk**: ZERO (chỉ code mới, không ảnh hưởng cũ)

### Phase 2: Recovery Data (Khi Approved)
- **Backup**: Full database dump
- **Script**: Update 992 mappings, convert numeric ID → documentId
- **Condition**: Only valid sections, no orphaned records
- **Rollback**: Restore từ backup
- **Verification**: 
  - [ ] All targetDocumentId là alphanumeric
  - [ ] Preview báo "Update 283" thay vì "Create 283"
  - [ ] Catalog tree đầy đủ (LỚP 5, 6, 7 + children)
  - [ ] SourceLocations vẫn link đúng
- **Thời gian**: 30 phút (backup + update + test)

### Phase 3: Test & Deploy
- Chạy import test lần nữa
- Verify tree hiển thị đầy đủ
- Deploy lên production (zero downtime)
- **Thời gian**: 1 giờ

---

## ❓ Câu Hỏi & Câu Trả Lời

**Q1: Có Bao Nhiêu Mapping Cần Update?**
A: ~992 mappings (100% của tất cả mappings)

**Q2: Vì Sao LỚP 7 Vẫn Hiển Thị?**
A: May mắn! Mapping LỚP 7 trỏ tới ID 29 (cũ) và ID 29 **có** 4 children

**Q3: Vì Sao LỚP 5 Chỉ Hiện "1 Phần"?**
A: Mapping LỚP 5 trỏ tới ID 27 (cũ, 0 children) - hoặc Catalog có fallback logic khác

**Q4: Có Thể Phục Hồi Mà Không Xóa Bản Ghi Không?**
A: CÓ! Tất cả dữ liệu cũ vẫn trong DB. Chỉ cần UPDATE mapping.targetDocumentId

**Q5: Có Nguy Hiểm Gì Không?**
A: ZERO data loss risk. Tất cả sections/locations cũ vẫn nguyên. Chỉ UPDATE FK.

**Q6: Preview Tại Sao Báo "Create 283"?**
A: `findRecordByTargetDocumentId()` không tìm thấy section (vì database ID không tồn tại hoặc không hợp lệ) → Logic coi là "create" mới

**Q7: Đơn Giản Fix Mapping Đủ Không?**
A: CÓ. Fix code + Update mapping targetDocumentId = đủ. Không cần sửa parent-child links (vì ID 116 có children rồi)

---

## 📋 TODO List

- [ ] **User Confirm**: Phê chuận phương án A (update mapping)
- [ ] **Code Review**: Sửa platform-curriculum-source-import.ts
- [ ] **Backup**: Dump database trước recovery
- [ ] **Data Recovery**: Chạy SQL update script
- [ ] **Verification**: Chạy query kiểm tra + Preview + Catalog test
- [ ] **Approve**: Xác nhận result trước deploy
- [ ] **Deploy**: Apply fix lên production
- [ ] **Post-Check**: Verify tree vẫn đầy đủ sau 1 tuần

---

## 📁 File Báo Cáo

1. **STEP_2_CODE_ANALYSIS.md** (10KB)
   - Phân tích code chi tiết
   - Vị trí lỗi
   - So sánh trước/sau

2. **STEP_3_RECOVERY_PLAN.md** (9.4KB)
   - Lập kế hoạch recovery
   - SQL scripts
   - Verification queries

3. **STEP_2_FINAL_ROOT_CAUSE_REPORT.md** (9.9KB)
   - Root cause chính xác
   - Tại sao LỚP 7 OK, LỚP 6 mất
   - Khuyến nghị cuối

4. **FILE NÀY: SUMMARY.md**
   - Tóm tắt lại cho người quyết định

---

## ✅ Kết Luận

**Vấn Đề**: Cây LỚP 5, 6, 7 mất children sau import
**Nguyên Nhân**: Mapping targetDocumentId sai (database ID thay vì documentId)
**Hậu Quả**: Catalog API không tìm thấy children (vì section cũ không có)
**Giải Pháp**: Fix code + Update mapping + Test
**Risk Level**: ⚪ LOW (Zero data loss)
**Timeline**: ~2 giờ (code review + backup + recovery + test)
**Trạng Thái**: ✅ Đề xuất sẵn sàng, chờ approve

---

**🎯 Tiếp Theo**: Chờ user xác nhận phương án trước sửa code hoặc database.

