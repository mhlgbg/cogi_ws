# ARTICLE LIST MODULE V1

## Module code và version
- Code runtime: `category-article-list` (tên hiển thị: **Article List**)
- Contract version: 1
- Schema version: 1

## Configuration schema (chính)
- `displayMode`: `featured | list | text-list | grid`
- `pageSize`, `showSearch`, `showPagination`
- `showModuleTitle`, `moduleTitle`, `useCategoryTitle`
- `showCover`, `showSummary`, `showPublishDate`, `showAuthor`, `showCategory`
- `showItemDivider`, `titleMaxLines`, `summaryMaxLines`
- `excludeArticleSlugs`
- `detailPagePath`, `passCategoryToDetail`
- `showReadMoreButton`, `readMoreLabel`, `readMorePagePath`, `passCategoryToReadMore`
- `defaultCoverUrl`

## Default configuration
- Mặc định hiển thị `list`, có tìm kiếm + phân trang, có cover + mô tả + ngày đăng.
- Không bật title module, không bật tác giả/category, không bật nút “Xem thêm”.

## Runtime Parameters
- `categorySlug`: fixed/route/pageQuery/instanceQuery
- `q`: instanceQuery
- `page`: instanceQuery
- `pageSize`: fixed

## Actions
- Output event: `articleSelected` (payload gồm `articleSlug`, `slug`, `documentId`, `categorySlug`).
- Nếu không cấu hình action binding, module tự điều hướng bằng `detailPagePath` hoặc fallback route article public.

## Display modes
- `featured`: bài đầu nổi bật, các bài sau dạng text list.
- `list`: danh sách dọc, có thể kèm ảnh + metadata.
- `text-list`: chỉ tiêu đề (và metadata nếu bật).
- `grid`: dạng lưới, số cột responsive theo cấu hình runtime.

## API sử dụng
- `GET /categories` để kiểm tra và resolve category theo `categorySlug`.
- `GET /articles` (status published, phân trang/sort/filter ở backend).

## Ví dụ cấu hình nhanh
- `categorySlug = tin-dao-tao`
- `displayMode = featured`
- `detailPagePath = /page/article-detail`
- `showReadMoreButton = true`, `readMorePagePath = /page/article-list`

## Hướng dẫn Visual Editor
1. Thêm module **Article List**.
2. Chọn category cố định hoặc để trống để lấy toàn tenant.
3. Chọn `displayMode`, bật/tắt metadata.
4. Cấu hình `detailPagePath` để tránh hardcode route cũ.
5. Nếu cần, bật nút “Xem thêm” và set `readMorePagePath`.

## Ví dụ điều hướng
- Từ List -> Detail: dùng `detailPagePath` + query `articleSlug`.
- Từ List -> Trang danh sách mở rộng: dùng nút “Xem thêm” + `categorySlug`.

## Giới hạn hiện tại
- Category hiện tại là phẳng (chưa có cây cha/con trong schema category), nên `include children` chưa áp dụng ở mức dữ liệu.
