# PAGE BUILDER IMAGE MODULE V1

## Nguồn dữ liệu
- `inline`: dữ liệu ảnh nằm trong Module Instance.
- `shared`: tham chiếu Shared Content type `image`.

## Media reference
- Ưu tiên `media.kind = "file-asset"` + `fileAssetId`.
- URL lưu kèm chỉ là dạng ổn định `/api/storage/files/:id/download` (không token, không hardcode host).
- Hỗ trợ URL external HTTP/HTTPS hợp lệ.

## Cấu hình trình diễn V1
- `width`, `maxWidth`, `align`
- `aspectRatio` (auto/1:1/4:3/16:9/3:1/4:1/custom)
- `objectFit`, `objectPosition`
- `borderRadius`
- `showTitle`, `showCaption`
- `lazy`
- `link`, `openInNewTab`

## Bảo mật
- Không lưu JWT hoặc token truy cập trong cấu hình ảnh.
- File private vẫn private; editor cảnh báo rõ khi đang chọn file private.
