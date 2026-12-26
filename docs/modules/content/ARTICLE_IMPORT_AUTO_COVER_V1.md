# Article Import Auto Cover V1

## Chinh sach

- Giữ cover do người dùng chủ động chọn.
- Khi import chưa có cover, chọn ảnh hợp lệ đầu tiên trong vùng Article đã trích xuất.
- Không có ảnh hợp lệ thì để cover trống.
- Không áp dụng ảnh mặc định.

## Thu tu xe anh

- Duyẹt ảnh theo thứ tự xuất hiện trong DOM đã trích xuất.
- Bỏ qua ảnh có dấu hiệu logo, icon, favicon, tracking, pixel, spacer hoặc kích thước 1x1.
- Chỉ chọn ảnh đã được Article Import chuyển thành FileAsset tenant hiện tại.
- URL ngoài domain hoặc HTTP chưa được xử lý thành Tenant FileAsset không được dùng làm cover.

## Tenant Storage

- Base64 và legacy media tiếp tục sử dụng checksum/object-key/dedup hiện có.
- Cover trỏ tới đúng `FileAsset` đã được import bằng reference `fa:<fileAssetId>`.
- Article controller bridge `fa:<fileAssetId>` sang một bản ghi `plugin::upload.file` duy nhất khi lưu.
- Bridge tái sử dụng upload file theo hash/provider/url, không upload lại object.
- Gỡ cover không xóa FileAsset đang được sử dụng trong rich-text/content blocks.

## Import Preview

Preview trả `article.cover` gồm `fileAssetId`, `fileAssetRef`, `url`, `name`, `mimeType` và `size`.

UI Import:

- Hiển thị cover tự động trong form tạo Article.
- Cho phép thay cover bằng file mới hoặc gỡ cover.
- Gỡ cover đánh dấu thay đổi và lưu `cover: null`.
- Bỏ file mới chọn sẽ khôi phục cover được import nếu cover chưa bị gỡ.
