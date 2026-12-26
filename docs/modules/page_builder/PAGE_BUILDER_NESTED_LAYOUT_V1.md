# PAGE BUILDER NESTED LAYOUT V1

## 1) Kiến trúc đệ quy
- `Page.layout.rows[]`
- Mỗi `row` có `cells[]`
- Mỗi `cell` có `cellType`:
  - `module`: render 1 module instance
  - `layout`: render `rows[]` con

## 2) Schema thực tế (mở rộng tương thích)
- `cell.cellType`: `module | layout` (legacy không có trường này vẫn chạy)
- `cell.rows`: chỉ dùng khi `cellType=layout`
- `cell.moduleType/moduleConfig/params/bindings/actions`: chỉ dùng khi `cellType=module`

## 3) Tương thích dữ liệu cũ
- Cell cũ có `moduleType` và không có `cellType` được hiểu là `module`.
- Không đổi `row.id`, `cell.id`, `instanceId` nếu không bắt buộc.
- Shared reference, action binding, params binding cũ được giữ nguyên.

## 4) Quy tắc MODULE/LAYOUT
- `layout` cell không chứa module trực tiếp.
- `module` cell không chứa nested rows.
- Backend validate độc lập để chặn payload sai cấu trúc.

## 5) Độ sâu và an toàn
- `MAX_ROW_DEPTH = 5` (row gốc depth=0).
- Validate backend:
  - depth vượt ngưỡng
  - `instanceId` trùng trong cùng page
  - cell vi phạm rule module/layout
  - action target không hợp lệ

## 6) Runtime render
- Runtime dùng renderer đệ quy chung cho mọi cấp:
  - `renderRows(rows)` gọi lại chính nó khi gặp `cellType=layout`.
- Module không cần biết đang ở cấp nào.
- Action dispatch tìm target theo toàn bộ cây, không giới hạn cùng row.

## 7) Utilities đệ quy
- Normalize layout (frontend/backend)
- Collect module cells toàn cây (action, usage, stats)
- Remap action target khi copy page/template bằng map old→new instanceId

## 8) Shared Content usage
- Shared Content usage scan theo toàn bộ cây, gồm cả nested rows.
- Module Catalog usage scan theo toàn bộ cây, không bỏ sót nested module.

## 9) Editor V1
- Cell có thể chuyển `module` ↔ `layout`.
- Chuyển `module -> layout`: giữ module bằng cách đưa vào row con đầu tiên.
- Chuyển `layout -> module`: nếu cấu trúc con 1 row/1 cell/module thì nâng ngược lên và giữ instance.
- Nested rows có thể được chỉnh trực tiếp trong editor qua nested JSON ở cell layout.

## 10) Lưu ý cho phát triển module
- Không giả định module chỉ nằm ở row cấp gốc.
- Mọi utility duyệt layout phải dùng traversal đệ quy.
- Mọi logic target theo `instanceId` phải lookup toàn cây.
