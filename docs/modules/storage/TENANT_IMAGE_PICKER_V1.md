# Tenant Image Picker V1

## Muc tieu

Tenant Image Picker chuan hoa viec chon, tai su dung va hien thi anh cho cac chuc nang quan tri va Page Builder cua tenant. Anh la tai nguyen chung cua tenant; Cover, SEO Image va cac truong khac chi la tham chieu.

## Kien truc

- Tenant Storage/FileAsset la nguon tai nguyen duoc uu tien.
- Strapi Upload van duoc su dung lam media relation cua Article.
- `fa:<fileAssetId>` la reference on dinh giua UI va FileAsset.
- Backend bridge `fa:<fileAssetId>` sang ban ghi `plugin::upload.file` neu Article schema hien tai yeu cau media relation Strapi.
- URL HTTP/HTTPS truc tiep duoc luu bang upload record compatibility co provider `external-url`, gom tenantId trong `provider_metadata`.
- Duong dan legacy `/uploads`, `/storage/...` va `/api/storage/files/:id/download` van duoc resolve boi co che media hien tai.

## Hop dong du lieu anh

Thanh phan frontend chon gia tri co mot trong cac dang:

- FileAsset: `{ kind: "file-asset", fileAssetId, fileAssetRef: "fa:<id>", url, name }`
- Upload moi: cung dung hop dong FileAsset sau khi upload.
- URL truc tiep: `{ kind: "external", url }`

Article `cover` va `seoImage` giau dung chung schema `media` hien tai. Khi user chon FileAsset, controller bridge va luu media relation cua upload file. Khi user chon URL truc tiep, backend tao ban ghi upload compatibility co tenant metadata, khong mo public bucket va khong luu JWT/signed URL.

## TenantImagePicker

Component dung chung: `cogi-framework/src/modules/content-management/components/TenantImagePicker.jsx`.

Props:

- `visible`
- `onClose`
- `onSelect`
- `title`
- `contextImages`: danh sach anh co san tu nguyen can goi

Bon tab:

- Tải ảnh mới
- Thư viện ảnh
- Ảnh có sẵn, chi hien thi khi co `contextImages`
- Nhập URL

Thu vien loc theo tenant hien tai, tim ten file va phan trang Backend. Nhan chon chi tra reference; khong copy hoac upload lai resource da chon.

## Upload va URL

Upload thong qua `/tenant/storage/upload`.

Upload moi va URL tai ve dung checksum SHA-256 cua tenant de deduplicate:

- Kiem tra kich thuoc toi da 10 MB.
- Kiem tra MIME va signature noi dung anh.
- Chuyen vao Tenant Storage/S3 dang co.
- Reuse FileAsset neu checksum da ton tai trong tenant.

Nhap URL tai ve dung `/tenant/storage/import-image-url` voi che do mac dinh `upload`.

Chong SSRF:

- Chi cho phep HTTP/HTTPS.
- Chan localhost, dia chi noi bo, mang rieng va IPv6 private.
- Kiem tra DNS va re-check sau moi redirect.
- Gioi han toi da 5 redirect, timeout 15 giay va 10 MB.
- Chi chap nhan PNG, JPEG, GIF, WebP, BMP, AVIF hoac SVG hop le co signature SVG.

URL truc tiep chi duoc xu ly tren phia browser va canh bao khi dung URL HTTP tren website HTTPS. URL nay phu thuoc vao website nguon; khong duoc luu vao Tenant Storage.

## Tich hop Article

Article Management su dung picker cho:

- Cover
- SEO Image

Danh sach anh co san duoc trich tu cac block dang sua:

- Rich Text bang DOMParser
- Media Block
- Slider Block

Nut “Lấy ảnh đầu tiên trong bài” duyet block theo thu tu va bo qua anh co dau hieu logo, icon, favicon, tracking, pixel, spacer hoac kich thuoc 1x1. Neu cover da ton tai se hoi xac nhan truoc khi thay the.

Giu cover state rieng khoi block form; chon Cover khong thay doi noi dung Article.

## Bo sung Cover hang loat

Endpoint: `POST /articles/batch-add-missing-covers`.

UI tich chon toi da 50 bai va hoi xac nhan truoc khi xu ly. Endpoint:

- Chi xu ly bai khong co Cover.
- Khong ghi de Cover hien co.
- Cap nhat cover cua draft va published neu ca hai ton tai, khong thay doi block, category, author, publicAt hay trang thai publish.
- Lay FileAsset tu Media/Slider hoac rich-text reference tenant Storage.
- Chay lai an toan va gioi han batch 50 bai.

Phan hoi gom tong chon, da bo sung, da co Cover, khong tim thay anh va loi.

## Phan giai nguon anh

Mechanism hien co:

- Tenant FileAsset: URL protected `/api/storage/files/:id/download`.
- Strapi Upload: provider metadata va bridged FileAsset.
- Legacy `/uploads` va `/storage/...`: resolve theo backend origin.
- External URL: giu URL truc tiep, co the hien thi tren browser neu source cho phep.
- Module default: Article List co `defaultCoverUrl`.
- Missing/error: Article List va Article Detail hien fallback/hide cover va khong lap tai vo han.

Article List uu tien:

1. Cover thuc te cua Article.
2. `defaultCoverUrl` cua module instance.
3. Placeholder/khong hien thi theo config hien tai.

Article Detail ton trong `showCover`.

## Tenant isolation va quyen

- Library filter bang tenant hien tai.
- FileAsset lookup khi bridge va batch filter tenant.
- External compatibility record co tenantId trong provider_metadata va lookup chi trong tenant khi bridge.
- Khong mo public toan bucket S3.
- URL tai ve phai qua Tenant Storage policy va quyen `article.manage`.

## Tham chieu va vong doi tai nguyen

- Mot FileAsset co the tham chieu boi cover, SEO image, rich text, media block va slider.
- Khi gỡ cover/SEO chi xoa tham chieu media, khong xoa object S3/FileAsset.
- Garbage Collector phai kiem tra moi tham chieu Article draft, published, block va cac module khac truoc khi xoa.
- Khong chay GC pha huy trong qua trinh trien khai nay.

## Tuong thich du lieu

Schema Article hien tai da ho tro media relation nhung khong co truong external URL rieng. Giai phap hien tai dung upload compatibility record, khong thay the schema cu va khong migration du lieu.

Han che:

- URL truc tiep khong dua vao Tenant Storage va khong co checksum.
- Batch rich-text chua import lai URL ngoai; no chi reuse reference tenant FileAsset hoac URL Storage hien co.
- Migration/mass GC legacy khong duoc thuc hien tu dong.

## File thay doi chính

- `cogi-framework/src/modules/content-management/components/TenantImagePicker.jsx`
- `cogi-framework/src/modules/content-management/pages/ArticleManagementPage.jsx`
- `cogi-framework/src/modules/content-management/services/articleService.js`
- `cogi-framework/src/modules/content-management/services/tenantStorageService.js`
- `cogi-framework/src/modules/page-builder/moduleRegistry.js`
- `cogi-framework/src/modules/page-builder/PageBuilderRuntime.jsx`
- `cogi-admin/src/api/storage/routes/storage.ts`
- `cogi-admin/src/api/storage/controllers/storage.ts`
- `cogi-admin/src/api/article/routes/article-batch.ts`
- `cogi-admin/src/api/article/controllers/article.ts`
- `cogi-admin/src/services/storage-service.ts`
- `cogi-admin/src/utils/file-asset-upload-bridge.ts`

## Kiem thu va gioi han

Da chay:

- Frontend production build.
- Strapi production build.
- Tenant storage policy regression: 12/12.
- Page Builder backend: 7/7.
- Page Builder runtime: 11/11.

Chua xac minh bang data thuc tenant dhcd vi khong khoi dong hoac thay doi backend/frontend process. UI/API/S3, URL redirect, tenant isolation va thao tac batch can owner kich hoat va xac minh tren Console.

Chua deploy Production.
