# ARTICLE DETAIL MODULE V1

## Module code và version
- Code runtime: `article-detail`
- Contract version: 1
- Schema version: 1

## Configuration schema (chính)
- Bật/tắt khối: `showTitle`, `showPublishedAt`, `showUpdatedAt`, `showAuthor`, `showCategory`, `showSummary`, `showCover`, `showContent`
- Trình bày: `titleFontSize`, `titleColor`, `titleFontWeight`, `titleAlign`, `metadataAlign`, `blockGap`

## Default configuration
- Hiện tiêu đề + ngày đăng + nội dung.
- Không hiện cover/tác giả/category/mô tả theo mặc định.

## Runtime Parameters
- `articleSlug`: required; nhận từ fixed/route/pageQuery/instanceQuery.

## Actions
- Không bắt buộc output event trong V1.

## Nội dung hiển thị
- Reuse dữ liệu article hiện có (không tạo kho riêng).
- Render block:
  - `shared.rich-text`
  - `shared.quote`
  - `shared.media`
  - `shared.slider`

## API sử dụng
- `GET /articles` với filter slug và `status=published`.

## Hướng dẫn Visual Editor
1. Thêm module **Article Detail**.
2. Cấu hình binding `articleSlug` (fixed hoặc nhận runtime).
3. Bật/tắt các thành phần metadata/cover/nội dung theo nhu cầu.
4. Chỉnh typography và khoảng cách block nếu cần.

## Ví dụ điều hướng với Article List
- Module List phát `articleSelected`.
- Runtime/action cấu hình cập nhật `articleSlug` cho module Detail hoặc navigate sang page chi tiết có query `articleSlug`.

## Giới hạn hiện tại
- SEO runtime-level theo Page chưa mở rộng sâu trong module này; module tập trung render nội dung và metadata bài viết.
