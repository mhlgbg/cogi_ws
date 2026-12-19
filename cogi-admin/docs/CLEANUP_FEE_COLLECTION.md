# Cleanup Fee Collection

Script cleanup dữ liệu nghiệp vụ quản lý khoản thu cũ:

- `cogi-admin/scripts/cleanup-fee-collection.js`

Script mặc định là `dry-run`. Script không được gọi bởi bootstrap, migration hoặc deploy.

## 1. Phạm vi

Script xử lý đúng **một tenant mỗi lần chạy**.

Script xóa dữ liệu theo tenant:

1. `payment_allocations` và link tables
2. `payments` và link tables
3. `fee_items` và link tables
4. `fee_sheets` và link tenant
5. `fee_sheet_classes` và link legacy nếu bảng còn tồn tại

Script không xóa:

- Learner
- User
- Class
- Enrollment
- Tenant
- Permission
- Payment Transaction
- Payment Profile
- Các bảng phân hệ khác

Script không dùng `CASCADE`.

## 2. Cấu hình

Script đọc cấu hình database giống backend Strapi:

- `DATABASE_CLIENT`
- `DATABASE_HOST`
- `DATABASE_PORT`
- `DATABASE_NAME`
- `DATABASE_USERNAME`
- `DATABASE_PASSWORD`
- `DATABASE_SSL`
- hoặc `DATABASE_URL`

Không hard-code mật khẩu trong script.

## 3. Dry-run Windows

Chạy tại thư mục `cogi-admin`:

```powershell
npm.cmd run cleanup:fee-collection -- --dry-run --target-env=local --tenant=cogi
```

Lệnh chỉ đọc database và hiển thị:

- database đang kết nối
- tenant trong scope
- số lượng bản ghi dự kiến xóa
- bảng legacy còn tồn tại
- tenant ngoài scope có dữ liệu fee
- quan hệ phụ thuộc
- cảnh báo cross-tenant

## 4. Execute LOCAL

Trước execute:

1. Tắt backend hoặc cho database ở chế độ maintenance.
2. Chạy dry-run.
3. Kiểm tra backup.
4. Chỉ execute khi scope đã xác nhận.

```powershell
npm.cmd run cleanup:fee-collection -- --execute --target-env=local --tenant=cogi --confirm-database=cogi_fw5 --confirm-scope=cogi --confirm-backup-verified --backup-dir="E:\backups\cogi"
```

Script sẽ:

- tạo PostgreSQL custom-format backup bằng `pg_dump`
- kiểm tra tenant, cross-tenant và dependency
- thực hiện cleanup trong một transaction
- rollback nếu có lỗi

Nếu `pg_dump` không nằm trong PATH, đặt:

```powershell
$env:PG_DUMP_PATH="C:\Program Files\PostgreSQL\16\bin\pg_dump.exe"
```

## 5. Ubuntu PRODUCTION

Không chạy bằng lệnh production cho đến khi chủ dự án xác nhận database và backup.

```bash
cd /srv/cogi/cogi-admin
npm run cleanup:fee-collection -- \
  --execute \
  --target-env=production \
  --allow-production \
  --tenant=cogi \
  --confirm-database=<TEN_DATABASE_NAME> \
  --confirm-scope=cogi \
  --confirm-backup-verified \
  --backup-dir=/srv/cogi/backups/fee-cleanup
```

Trên Ubuntu phải có `pg_dump` trong PATH hoặc biến:

```bash
export PG_DUMP_PATH=/usr/bin/pg_dump
```

Production cần xác nhận thêm:

- `--allow-production`
- `--confirm-database=<database-name>`
- `--confirm-scope=<tenant-code>`

## 6. Thứ tự triển khai production

1. Dừng hoặc bảo trì backend.
2. Xác nhận đây là đúng database PostgreSQL production.
3. Chạy dry-run (hoặc chạy tương tác để script tự hỏi tenant).
4. Kiểm tra tenant ngoài scope không bị ảnh hưởng.
5. Kiểm tra không có cross-tenant allocation.
6. Tạo backup ngoài máy chủ database nếu chính sách vận hành yêu cầu.
7. Execute bằng lệnh production.
8. Kiểm tra các bảng fee còn lại.
9. Khởi động phiên bản backend mới có schema clean refactor.
10. Khởi động frontend và tạo FeeSheet/FeeItem thử.

Strapi đồng bộ schema khi backend khởi động. Sau cleanup, khởi động backend mới để schema `FeeSheet`/`FeeItem` đồng bộ.

## 7. Kiểm tra sau cleanup

```sql
SELECT COUNT(*) FROM fee_sheets;
SELECT COUNT(*) FROM fee_items;
SELECT COUNT(*) FROM payments;
SELECT COUNT(*) FROM payment_allocations;
```

Đối với tenant scope cụ thể, kiểm tra qua các link tenant tương ứng.

Kiểm tra dữ liệu dùng chung:

```sql
SELECT COUNT(*) FROM learners;
SELECT COUNT(*) FROM user_permissions_users;
SELECT COUNT(*) FROM classes;
SELECT COUNT(*) FROM enrollments;
SELECT COUNT(*) FROM tenants;
```

Tên bảng user/permission có thể khác theo phiên bản database; script không xóa các bảng đó.

## 8. Rollback

Nếu có backup custom-format:

```powershell
pg_restore --clean --if-exists --no-owner --no-privileges --dbname=cogi_fw5 "E:\backups\cogi\backup.dump"
```

Trên Ubuntu:

```bash
pg_restore --clean --if-exists --no-owner --no-privileges --dbname=<TEN_DATABASE_NAME> /srv/cogi/backups/fee-cleanup/backup.dump
```

Chỉ chạy rollback khi backend đã dừng và chủ dự án xác nhận.
