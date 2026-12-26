# PAGE BUILDER MENU MODULE V1

## Mục tiêu
- Dùng chung cho mọi tenant COGI, không hardcode cho từng website.
- Render menu độc lập trong Page Builder Runtime, không phụ thuộc Public Layout legacy.
- Hỗ trợ cấu hình trình bày ở mức Module Instance và dùng lại dữ liệu menu qua Shared Content.

## Nguồn dữ liệu hỗ trợ
- `inline`: khai báo menu JSON trực tiếp trong instance.
- `shared`: tham chiếu Shared Content type `menu` bằng `sharedCode`.
- `tenant-config`: dùng cấu hình tenant key (mặc định `menuJournal`) để tương thích legacy.

## Cấu hình trình bày V1
- `layout`: `horizontal | vertical`
- `align`: `left | center | right`
- `maxWidth`
- `sticky`
- `showHomeIcon`
- `showAccount`
- Màu sắc: nền/chữ/hover/submenu
- Typography: `fontSize`, `fontWeight`
- Khoảng cách/kích thước: `itemHeight`, `itemSpacing`

## Hành vi runtime
- Tự resolve internal link theo tenant/domain (`/t/:tenantCode` khi chạy main domain).
- Giữ nguyên external link, mở tab mới an toàn.
- Active menu theo route hiện tại; menu đa cấp hỗ trợ dropdown/submenu.
- Responsive mobile với nút hamburger.
- Account area tùy chọn:
  - chưa đăng nhập: nút đăng nhập.
  - đã đăng nhập: dropdown điều hướng và đăng xuất.

## Quy tắc tương thích và an toàn
- Không thay đổi ID Module Instance hiện có.
- Không phá dữ liệu menu cũ: vẫn đọc được `menuJournal` hoặc `items`.
- Không tự động thay đổi Tenant Config legacy.
- Không dùng dữ liệu query để cấp quyền; quyền vẫn do backend/context hiện hữu.
