# PAGE BUILDER MEDIA REFERENCE CONVENTION

## Mục tiêu
Chuẩn hóa cách lưu tham chiếu media cho Image/Slider trong Page Builder để ổn định giữa môi trường dev/prod và không lộ token.

## Quy ước
- Ưu tiên:
  - `kind: "file-asset"`
  - `fileAssetId: <number>`
  - `url: "/api/storage/files/:id/download"` (không kèm `jwt`, `token`, `mediaToken`)
- External URL hợp lệ:
  - `kind: "external"`
  - `url: "https://..."`

## Không được lưu
- URL có query token (`jwt=...`, `token=...`, `mediaToken=...`)
- Hostname/port backend hardcode chỉ để tham chiếu lâu dài.
- Presigned URL tạm thời làm dữ liệu persistent.

## Tương thích dữ liệu cũ
- Nếu dữ liệu cũ chứa URL download có token hoặc localhost, hệ thống chuẩn hóa về file-asset reference và URL download ổn định khi đọc/ghi.
