# PAGE BUILDER VISUAL EDITOR V1

## Mục tiêu
- Thay modal chỉnh sửa Page bằng màn hình Visual Editor toàn không gian.
- Quản trị Nested Layout bằng giao diện trực quan (không bắt buộc JSON).
- Tái sử dụng layout tree state, runtime renderer và module registry hiện có.

## Bố cục màn hình
- Toolbar trên cùng (sticky): quay lại, trạng thái, desktop/tablet/mobile, ẩn/hiện panel, lưu/publish.
- Structure Navigator bên trái: cây Page → Row → Cell → Nested Rows/Module.
- Visual Canvas ở giữa: render trực tiếp từ layout state chưa lưu.
- Configuration Panel bên phải: chỉ hiện cấu hình node đang chọn.

## Trạng thái chính
- Một `layout tree` duy nhất trong `form.layout`.
- `selectedNode` tách biệt khỏi dữ liệu layout.
- Hệ thao tác chỉnh sửa theo `rowsPath` để cập nhật đúng nhánh nested.
- Cảnh báo rời trang khi có thay đổi chưa lưu.

## Canvas và lựa chọn node
- Canvas dùng `PageBuilderRuntimePage` với dữ liệu page đang chỉnh sửa.
- Trong chế độ thiết kế, click trên canvas được chặn điều hướng để chọn node.
- Đồng bộ lựa chọn giữa navigator và config panel.
- Runtime trong editor dùng placeholder cho Row/Cell/Nested rỗng thay vì báo lỗi module chưa đăng ký khi chưa chọn module.
- Canvas gắn metadata node (`data-pb-row-id`, `data-pb-cell-id`) để map click về đúng `rowsPath`.

## Cấu hình theo node
- Page: metadata, slug, SEO, template/home.
- Row: width/gap/background cơ bản.
- Cell: span + cell type.
- Module: render form cấu hình từ `moduleRegistry.configSchema/defaultConfig` theo Module Contract; module mới đăng ký vào registry tự dùng được mà không sửa Visual Editor.
- JSON editor giữ ở mục nâng cao (ẩn mặc định) cho các trường hợp đặc biệt.

## Giới hạn V1
- Chưa có drag-and-drop.
- Responsive preview hiện dựa trên canvas width mode trong editor; cần mở rộng iframe preview ở bản sau nếu cần mô phỏng viewport tách biệt hoàn toàn.
