# Docker hóa COGI Backend (Phase 1)

Tài liệu này chỉ phục vụ triển khai **một backend instance** trên Ubuntu, chưa public port Internet, chưa tích hợp Nginx frontend.

## 1) Files triển khai

- `Dockerfile`
- `.dockerignore`
- `docker/entrypoint.sh`
- `docker-compose.backend.yml`
- `deploy/backend.env.example`

## 2) Chuẩn bị file env runtime

```bash
sudo mkdir -p /etc/cogi/backend
sudo cp /opt/cogi/backend/deploy/backend.env.example /etc/cogi/backend/backend.env
sudo chown root:root /etc/cogi/backend/backend.env
sudo chmod 600 /etc/cogi/backend/backend.env
```

Điền các giá trị bắt buộc trong `/etc/cogi/backend/backend.env`, đặc biệt:

- Nhóm khóa Strapi phải giữ nguyên từ Windows:
  - `APP_KEYS`
  - `API_TOKEN_SALT`
  - `ADMIN_JWT_SECRET`
  - `TRANSFER_TOKEN_SALT`
  - `JWT_SECRET`
  - `ENCRYPTION_KEY`
- Biến DB và URL công khai.

## 3) Build và chạy

```bash
cd /opt/cogi/backend
docker compose -f docker-compose.backend.yml build
docker compose -f docker-compose.backend.yml up -d
```

Xem logs:

```bash
docker compose -f docker-compose.backend.yml logs -f cogi-backend
```

## 4) Filesystem permissions (không dùng chmod 777)

Image chạy bằng user `cogi` với UID/GID cố định `10001:10001`.

```bash
sudo chown -R 10001:10001 /srv/cogi/uploads /srv/cogi/storage
sudo find /srv/cogi/uploads /srv/cogi/storage -type d -exec chmod 750 {} \;
sudo find /srv/cogi/uploads /srv/cogi/storage -type f -exec chmod 640 {} \;
```

## 5) Bind mounts

- `/srv/cogi/uploads` -> `/app/public/uploads`
- `/srv/cogi/storage` -> `/app/storage`
- `/etc/cogi/backend/database-password` -> `/run/secrets/backend_database_password:ro`

`UPLOADS_ROOT` và `STORAGE_ROOT` trong env mẫu đang trỏ lần lượt `./public/uploads` và `./storage`.

## 6) Healthcheck

Container healthcheck gọi:

- `GET http://127.0.0.1:1337/admin`
- healthy khi status `2xx` hoặc `3xx`

## 7) Lưu ý side-effects khi khởi động

Trong bootstrap hiện tại, backend vẫn có các tác vụ ghi DB khi startup:

- seed game types
- init service-sales master data
- ensure indexes
- seed survey template khi chưa tồn tại

Ngoài ra có các runner nền có thể bật/tắt qua env:

- `GAME_XP_RUNNER_ENABLED`
- `STRAVA_SYNC_RUNNER_ENABLED`
- `STRAVA_WEBHOOK_RUNNER_ENABLED`
- `STRAVA_WEBHOOK_HANDLER_ENABLED`
- `STRAVA_WEBHOOK_CHECK_ON_BOOT`
- mail queue (`MAIL_QUEUE_ENABLED`)

Vì database đã clone từ production, cần xác nhận rủi ro này trước khi cho backend thử nghiệm chạy vào DB đó.

## 8) Preflight (không khởi chạy Strapi)

Xác nhận network chỉ nội bộ Docker:

```bash
docker network inspect cogi-db-network --format '{{.Name}} internal={{.Internal}}'
```

Kiểm tra image runtime + quyền đọc secret + quyền ghi storage + UID/GID:

```bash
docker compose -f /opt/cogi/backend/docker-compose.backend.yml build
docker run --rm \
  --env-file /etc/cogi/backend/backend.env \
  --network cogi-db-network \
  -v /etc/cogi/backend/database-password:/run/secrets/backend_database_password:ro \
  -v /srv/cogi/uploads:/app/public/uploads \
  -v /srv/cogi/storage:/app/storage \
  --entrypoint sh \
  cogi-backend:phase1 \
  -lc 'id; test "$(id -u)" = "10001"; test "$(id -g)" = "10001"; test -r /run/secrets/backend_database_password; test -w /app/public/uploads; test -w /app/storage'
```

Kiểm tra TCP PostgreSQL và xác thực bằng `pg` (không chạy Strapi):

```bash
docker run --rm \
  --env-file /etc/cogi/backend/backend.env \
  --network cogi-db-network \
  -v /etc/cogi/backend/database-password:/run/secrets/backend_database_password:ro \
  --entrypoint node \
  cogi-backend:phase1 \
  -e "const fs=require('fs');const {Client}=require('pg');(async()=>{const p=(process.env.DATABASE_PASSWORD||'').trim()||fs.readFileSync(process.env.DATABASE_PASSWORD_FILE,'utf8').trim();const c=new Client({host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT),database:process.env.DATABASE_NAME,user:process.env.DATABASE_USERNAME,password:p,ssl:String(process.env.DATABASE_SSL).toLowerCase()==='true'?{rejectUnauthorized:String(process.env.DATABASE_SSL_REJECT_UNAUTHORIZED).toLowerCase()!=='false'}:false});await c.connect();const r=await c.query('select 1 as ok');console.log(r.rows[0]);await c.end();})().catch(e=>{console.error(e.message);process.exit(1);});"
```

## 9) Đóng gói source từ Windows để SCP

Từ `E:\Codes\cogi_ws`:

```powershell
powershell -ExecutionPolicy Bypass -File .\cogi-admin\deploy\package-backend.ps1
```

Script tạo gói `cogi-backend-phase1-src-<timestamp>.tar.gz` ở `E:\Codes\cogi_ws`.
Sau khi tạo gói, script tự kiểm tra đầy đủ module API, migration và bắt buộc có:
- `src/api/storage/routes/storage.ts`
- `src/api/storage/controllers/storage.ts`

Nếu thiếu module hoặc file bắt buộc, script sẽ dừng với exit code khác `0` và xóa artifact lỗi.

SCP sang Ubuntu:

```powershell
scp .\cogi-backend-phase1-src-<timestamp>.tar.gz <user>@<ubuntu-host>:/opt/cogi/
```
