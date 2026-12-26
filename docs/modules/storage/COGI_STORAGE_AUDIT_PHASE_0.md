# COGI Storage – Audit Phase 0 (Performance, Reliability, Security)

## Executive Summary

- Hệ thống Storage hiện tại đã có kiến trúc Tenant Storage + File Asset rõ ràng, hỗ trợ `local` và `s3`, có phân vùng object key theo tenant và có policy kiểm tra quyền upload theo tenant/feature/module.
- Luồng download `/api/storage/files/:id/download` hiện tải trực tiếp từ S3 qua backend cho mỗi request và đang chuyển mọi lỗi không phân loại thành HTTP 500 generic (`Failed to download file`), làm mất ngữ cảnh lỗi ở response client.
- Thông báo `Please reduce your request rate.` không xuất hiện trong source code, khả năng cao phát sinh từ upstream S3/SDK layer và bị bọc lại thành lỗi 500 generic ở controller.
- Chưa có cơ chế điều tiết S3 dùng chung (global concurrency limiter / scheduler / priority queue), chưa có circuit breaker, chưa có single-flight; do đó tải đồng thời giữa download người dùng và import nền có thể ảnh hưởng chéo nếu dùng chung bucket/credential.
- Cache hiện tại còn hạn chế: có `Cache-Control` cho static local `/storage` middleware, nhưng download API cho S3 chưa thiết lập ETag/Last-Modified/304, chưa có Nginx cache và chưa có backend memory cache/dedup request.
- Bảo mật tenant ở mức truy cập private file theo JWT/token đã có, nhưng việc nhận token qua query string (`jwt`, `token`, `mediaToken`) làm tăng rủi ro lộ token qua access log/proxy log nếu production chưa masking.

---

## Current Architecture

### 1) Thành phần liên quan Storage

#### Controller / Route
- `api::storage` custom route + controller:
  - Upload/list/summary/delete/restore/download: `src/api/storage/routes/storage.ts`.
  - Download thực thi tại `downloadFileAsset`: `src/api/storage/controllers/storage.ts`.

#### Service / Utility
- Storage service trung tâm:
  - `src/services/storage-service.ts` (upload local/s3, head object, register object, upload by objectKey, test connection).
- Delivery utility:
  - `src/utils/file-asset-delivery.ts` (trả file local hoặc S3 object qua backend).

#### Middleware / Policy
- Middleware static:
  - `src/middlewares/storage-static.ts` (serve `/uploads`, `/storage` local; chặn private/S3 trực tiếp ở `/storage`).
- Middleware chain:
  - `config/middlewares.ts` đăng ký `global::storage-static`.
- Upload access policy:
  - `src/policies/tenant-storage-upload-access.ts` (tenant membership + feature/module/entityType checks).

#### Content Types
- `tenant-storage`: `src/api/tenant-storage/content-types/tenant-storage/schema.json`.
- `file-asset`: `src/api/file-asset/content-types/file-asset/schema.json`.
- Validation lifecycle của file-asset:
  - `src/api/file-asset/content-types/file-asset/lifecycles.ts`.

### 2) Luồng nghiệp vụ chính

#### Upload
1. Route `POST /tenant/storage/upload` gọi `storage.uploadTenantStorageFile`.
2. Qua policy `global::tenant-storage-upload-access`.
3. `storageService.uploadLocalFile`:
   - Resolve tenant storage config.
   - Tính checksum SHA-256, dedupe theo tenant checksum.
   - Theo provider: `s3` thì PutObject; `local` thì ghi disk.
   - Tạo bản ghi `file-asset`.

#### Download / Preview
1. Route `GET /storage/files/:id/download` (auth=false).
2. `downloadFileAsset`:
   - Load file asset theo id/documentId.
   - Nếu `isPublic=true` => trả file ngay.
   - Nếu private => yêu cầu `jwt` hoặc `token` hoặc `mediaToken`.
3. `sendStoredFileResponse`:
   - S3: `GetObject`, đọc toàn bộ body vào Buffer, trả về.
   - Local: đọc file từ disk, trả về.

> Hiện “preview” và “download” dùng cùng endpoint, khác nhau chủ yếu ở `Content-Disposition` (inline/attachment).

#### Delete / Restore
- Delete: soft-delete (`status='DELETED'`, `isDeleted=true`) trong DB.
- Restore: trả lại `status='ACTIVE'`, `isDeleted=false`.
- Không có xoá object vật lý S3 trong luồng delete business hiện tại.

#### Kiểm tra tồn tại file
- Đã có hàm `headS3ObjectAtKey` (HeadObject) trong storage service.
- Hiện đang được dùng chủ yếu cho import flow (article-import), chưa expose thành endpoint generic riêng.

### 3) Tổ chức bucket/key/prefix và chia sẻ tài nguyên

- Key local/S3 đều có prefix tenant:
  - local path dạng `tenants/<tenantCode>/<module>/<year>/<month>/<file>`.
  - S3 root build từ `basePath/rootPath` + tenant.
- Cấu hình S3 lấy từ:
  - `tenant-storage.settings` + fallback env (`VIETTEL_S3_*`).
- Credential resolve theo alias (`credentialRef`) với allow-list env.
- Vì `bucket`/`credentialRef` có fallback env global, nhiều tenant có thể dùng chung bucket/credential nếu cấu hình tenant không tách riêng.

---

## Storage Request Flow

### A. Download API (`storage.downloadFileAsset`) – traced

1. Parse `:id`  
2. `findFileAssetForDownloadOrThrow`  
3. Nếu public => `sendStoredFileResponse`  
4. Nếu private:
   - `mediaToken` (assessment runtime) hoặc
   - `jwt` (xác thực membership tenant) hoặc
   - `token` (admission token)
5. Nếu bất kỳ lỗi không match nhánh đã map => log error + HTTP 500 generic.

### B. S3 call pattern khi trả 1 file

- Đường download S3 hiện gọi `GetObject` trực tiếp.
- Không có pre-check HEAD cho download thường.
- Body được buffer full trong memory trước khi trả response (không streaming passthrough).

### C. S3 call pattern trong import nền (điển hình article import)

- Có các chuỗi gọi lặp: `headS3ObjectAtKey` + `findFileAssetByTenantObjectKey` + `registerExistingS3Object`/`uploadBufferAtObjectKey`.
- Khi lượng media lớn, số call S3 tăng nhanh theo số item import.

---

## Existing Capabilities

## Đã triển khai

- Tenant-scoped metadata model (`tenant-storage`, `file-asset`).
- Dedupe theo checksum trong upload flow.
- Permission gate upload theo tenant membership + feature/module/entityType.
- Runtime media token cho assessment runtime.
- S3 connection test endpoint qua platform controller.
- Soft-delete/restore metadata của file asset.

## Triển khai một phần

- Signed URL:
  - Có helper tạo presigned URL (`buildS3SignedUrl`) nhưng chưa tích hợp vào luồng download chính.
- Download telemetry:
  - Schema có `downloadCount`, `lastAccessAt`, nhưng chưa thấy cập nhật trong luồng download hiện tại.
- Caching:
  - Có `Cache-Control: public, max-age=300` cho static local middleware `/storage`.
  - Chưa thấy chiến lược cache tương đương cho luồng S3 download API.

## Chưa triển khai (theo phạm vi storage download/import)

- Global S3 request scheduler / shared concurrency limiter.
- Priority giữa traffic người dùng và background import.
- Single-flight cho cùng object request đồng thời.
- Circuit breaker khi S3 throttling.
- Metrics storage tập trung (attempt/retry/throttle/request-id) trong system info.
- ETag/Last-Modified/304 flow cho download API S3.
- Nginx cache/rate-limit config chuyên biệt cho storage trong repo hiện có.

---

## Root Cause Analysis

## Các nguyên nhân đã xác nhận

1. **Thông điệp lỗi upstream bị bọc thành 500 generic ở download API**
   - `downloadFileAsset` catch lỗi và trả `ctx.internalServerError('Failed to download file')` cho lỗi không match nhánh cụ thể.
   - Đây là cơ chế làm mất error code/status chi tiết ở response.

2. **Không có cấu hình retry/concurrency chuyên biệt cho S3 client trong code**
   - `S3Client` được tạo với `endpoint/region/forcePathStyle/credentials`; không thấy set `maxAttempts`, `retryMode`, `requestHandler`, `maxSockets`, timeout riêng trong storage path.

3. **S3 client được khởi tạo theo nhu cầu call-site, không thấy singleton/shared scheduler**
   - Tạo mới client trong cả `storage-service` và `file-asset-delivery`.

4. **Download S3 không có cache tầng backend/nginx trong repository**
   - Luồng download API trả trực tiếp từ backend mỗi lần request.
   - Nginx gateway hiện chỉ proxy cơ bản, không thấy directive cache/rate-limit cho storage.

5. **Article import có thể phát sinh chuỗi call S3 lớn**
   - Có nhiều đoạn loop gọi HEAD/find/register/upload theo từng media.
   - Nếu dùng chung bucket/credential với luồng download, có rủi ro cạnh tranh quota/rate.

## Giả thuyết mạnh nhưng chưa xác nhận (cần production evidence)

- Thông điệp `Please reduce your request rate.` nhiều khả năng từ S3 provider/SDK response layer (không tìm thấy literal này trong source).
- Mức độ ảnh hưởng chéo tenant phụ thuộc cấu hình thực tế `tenant-storage.settings` (bucket/credentialRef) ở production.
- Query-string token có thể đi vào access log ở hạ tầng production nếu không mask/log-format phù hợp.

---

## Performance Bottlenecks

1. **Buffer toàn bộ object vào RAM trước khi trả response**
   - `GetObject` -> `transformToByteArray/streamToBuffer` -> `ctx.body = buffer`.
2. **Thiếu request coalescing cho cùng file**
   - Không có single-flight/memoization in-flight.
3. **Thiếu cache cho S3 download API**
   - Không ETag/Last-Modified/304.
   - Không nginx cache theo repo config hiện tại.
4. **Tạo S3 client lặp lại theo request/path**
   - Chưa thấy tầng shared client manager có throttle/scheduler.
5. **Background import có thể “ăn” chung ngân sách S3**
   - Không có lớp ưu tiên traffic foreground.

---

## Security Findings

## Điểm tốt hiện có

- Private file cần token/JWT tương ứng trước khi download.
- JWT private check có membership active theo tenant.
- Admission token check tenant + application linkage.
- Upload policy ràng buộc tenant feature/permission/module/entityType.

## Rủi ro và khoảng trống

1. **Token/JWT trên query string**
   - `jwt`, `token`, `mediaToken` đi qua URL query.
   - Cần rà soát log masking ở Nginx/ingress/APM để tránh lộ token.

2. **Error log chưa chuẩn hóa cho forensic S3**
   - Controller log object lỗi nhưng client chỉ nhận generic 500.
   - Chưa thấy chuẩn hóa field như `error.name`, `error.code`, `httpStatusCode`, `requestId`, `attempts`, `totalRetryDelay`.

3. **Cache isolation chưa được thiết kế cho private download**
   - Hiện chưa bật cache reverse proxy cho storage, nên chưa thấy leak cache.
   - Nếu bật cache sau này mà không tách key theo visibility/token/tenant có nguy cơ lộ chéo tenant.

4. **Revoke quyền truy cập object chưa có lớp signed URL chính thức**
   - Chưa dùng presigned URL cho flow download chính => revoke dựa vào app auth + status DB.

---

## Proposed Architecture (Target State)

> S3 vẫn là source of truth; cache local/nginx chỉ là lớp tái tạo được.

1. **Local Disk Cache (Ubuntu) – readonly cache layer**
   - Cache file theo key `{bucket, objectKey, etag/version}`.
   - TTL + size quota + background eviction.

2. **Nginx Cache cho public media**
   - Chỉ áp dụng file public.
   - Cache key không chứa token riêng tư.
   - Purge/invalidate theo versioned URL hoặc short TTL.

3. **HTTP cache browser**
   - Trả `Cache-Control`, `ETag`, `Last-Modified`.
   - Hỗ trợ `If-None-Match`/`If-Modified-Since` -> 304.

4. **Single-flight cho cùng object**
   - Gộp request đồng thời cùng object trong 1 backend instance.

5. **S3 request scheduler dùng chung**
   - Shared queue + per-op concurrency caps (GET/HEAD/PUT).
   - Bucket-level/token-bucket để tránh burst.

6. **Rate limiter + concurrency limiter ở app layer**
   - Riêng cho import/background worker và endpoint nhạy cảm.

7. **Retry policy chuẩn hóa**
   - Exponential backoff + jitter + cap.
   - Phân loại retryable/non-retryable rõ ràng.

8. **Ưu tiên foreground > background**
   - Tách lane queue: user-facing download lane ưu tiên cao.

9. **Circuit breaker cho S3 throttling**
   - Mở mạch khi throttle/error spike.
   - Fast-fail có kiểm soát + degrade strategy.

10. **Storage metrics trong System Info**
   - Thu thập: request count theo op, p95/p99 latency, throttle count, retries, breaker state, cache hit ratio.

### Tương thích Blue-Green, multi-instance, tenant isolation

- Shared state cho scheduler/rate-limit nên đặt ở Redis (không giữ cứng in-memory nếu cần consistency liên instance).
- Cache key phải chứa tenant/bucket/object + visibility semantics.
- Rollout theo feature flag để safe với blue-green.

---

## Implementation Roadmap

### Phase 1 – Observability & Error Taxonomy
- Chuẩn hóa logging + metric fields cho S3 errors.
- Trả mã lỗi nội bộ có phân loại (không lộ secret), giữ requestId để truy vết.

### Phase 2 – Resilience Core
- Shared S3 client manager + retry/backoff/jitter policy.
- Global scheduler + concurrency/rate limiter.
- Priority lane foreground/background.

### Phase 3 – Caching
- HTTP cache headers/304 trên download API.
- Optional local disk cache + Nginx cache cho public objects.

### Phase 4 – Security Hardening
- Giảm phụ thuộc token query string (ưu tiên Authorization header hoặc short-lived signed URL).
- Log masking rule cho token/query.

### Phase 5 – Progressive Rollout
- Feature flags + canary tenant.
- SLO dashboard + rollback criteria.

---

## Risks and Open Questions

1. Production hiện có dùng thêm Nginx/Ingress config ngoài repo không?
2. Access log format hiện tại có ghi full query string hay đã mask token?
3. Tenant thực tế đang chia sẻ bucket/credential ở mức nào?
4. Tỷ lệ traffic download vs import tại giờ cao điểm?
5. Có CDN/proxy lớp ngoài đang cache media không?
6. Có policy giới hạn từ Viettel IDC áp dụng theo account/bucket/IP nào?

---

## Evidence Index (File + Line)

### Core storage routes/controllers
- `cogi-admin/src/api/storage/routes/storage.ts`: 40, 42, 96, 97, 99
- `cogi-admin/src/api/storage/controllers/storage.ts`: 186, 187, 189, 192, 370, 378, 383, 384, 385, 401, 407, 437, 438, 682, 694, 695, 716

### Storage service & S3 client
- `cogi-admin/package.json`: 48, 49, 53
- `cogi-admin/src/services/storage-service.ts`: 5, 11, 122, 125, 150, 155, 159, 163, 169, 283, 286, 301, 307, 308, 309, 311, 325, 333, 336, 339, 349, 385, 393, 407, 435, 499, 513, 572, 586, 587, 588, 593, 597, 695, 727, 749, 780, 837, 858, 860, 861, 864, 874, 920

### File delivery path
- `cogi-admin/src/utils/file-asset-delivery.ts`: 3, 131, 139, 150, 155, 199, 203, 213, 219, 220, 221, 223, 225, 226, 239, 240

### Middleware / proxy / cache
- `cogi-admin/config/middlewares.ts`: 93, 122, 124
- `cogi-admin/src/middlewares/storage-static.ts`: 42, 61, 81, 86, 87, 105, 106
- `cogi-nginx/nginx.gateway.conf`: 3, 8, 21, 23, 40, 41, 48, 49

### Content type + lifecycle
- `cogi-admin/src/api/tenant-storage/content-types/tenant-storage/schema.json`: 7, 27, 40, 63, 69
- `cogi-admin/src/api/file-asset/content-types/file-asset/schema.json`: 7, 29, 35, 64, 77, 95, 99, 115, 119
- `cogi-admin/src/api/file-asset/content-types/file-asset/lifecycles.ts`: 69, 137, 212, 213, 220, 274, 281

### Upload access policy
- `cogi-admin/src/policies/tenant-storage-upload-access.ts`: 60, 61, 64, 65, 68, 69, 72, 73, 96, 97, 105, 106, 136, 142, 195, 229, 236, 237, 296, 300, 500, 506, 518, 531, 535, 537, 538, 541, 560, 581, 588, 614

### Import/background flows touching storage
- `cogi-admin/src/api/article-import/services/article-import.ts`: 5, 575, 907, 909, 1050, 1055, 1060, 1081, 1123, 1127, 1130, 1152, 1189
- `cogi-admin/src/api/resource-import/services/resource-import.ts`: 5, 416, 419

### Runtime/media token and URL pattern
- `cogi-admin/src/api/assessment-runtime/services/assessment-runtime.ts`: 447

### Legacy storage usage / upload plugin bridge
- `cogi-admin/src/utils/file-asset-upload-bridge.ts`: 5, 98, 149
- `cogi-admin/src/api/community/services/community.ts`: 16
- `cogi-admin/src/api/learning-management/services/learning-management.ts`: 22
- `cogi-admin/src/api/sports-profile/services/sports-profile.ts`: 374
- `cogi-admin/src/api/photo-frame-campaign/services/photo-frame-campaign.ts`: 854, 897
- `cogi-admin/src/api/sports-club/services/sports-club.ts`: 5
- `cogi-admin/src/api/sports-achievement-template/services/sports-achievement-template.ts`: 16
- `cogi-admin/src/api/admission-application/services/admission-application.ts`: 941
- `cogi-admin/src/api/candidate-exam/services/candidate-exam.ts`: 686, 692, 698, 706

