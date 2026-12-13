# COGI Phase 2 - Frontend + Nginx (staging only)

## 1) Mục tiêu

- Build frontend React/Vite thành static assets trong container `cogi-frontend`.
- Dùng `cogi-nginx-gateway` làm reverse proxy cho backend + frontend.
- Không publish backend/postgres, chỉ publish Nginx trên localhost để test qua SSH tunnel.

## 2) Kiến trúc network

- `cogi-db-network`: backend + postgres (đã có, internal).
- `cogi-app-network`: backend + frontend + nginx-gateway (nên tạo internal).
- Nginx **không** vào `cogi-db-network`.
- Postgres **không** vào `cogi-app-network`.

Tạo network (nếu chưa có):

```bash
docker network create --driver bridge --internal cogi-app-network
```

Attach backend vào app network:

```bash
docker network connect cogi-app-network cogi-backend
```

## 3) Chuẩn bị env build frontend

```bash
sudo mkdir -p /etc/cogi/nginx
sudo cp /opt/cogi/nginx/deploy/nginx.env.example /etc/cogi/nginx/nginx.env
sudo chown root:root /etc/cogi/nginx/nginx.env
sudo chmod 600 /etc/cogi/nginx/nginx.env
```

## 4) Build và chạy phase 2

```bash
cd /opt/cogi/nginx
docker compose --env-file /etc/cogi/nginx/nginx.env -f docker-compose.phase2.yml build
docker compose --env-file /etc/cogi/nginx/nginx.env -f docker-compose.phase2.yml up -d
docker compose --env-file /etc/cogi/nginx/nginx.env -f docker-compose.phase2.yml ps
```

## 5) Truy cập test không public

Nginx bind localhost `127.0.0.1:8080` (hoặc port trong env).

Từ máy local:

```bash
ssh -L 18080:127.0.0.1:8080 <user>@<ubuntu-host>
```

Mở trình duyệt:

- `http://127.0.0.1:18080`

## 6) Routing chính

- Backend proxy: `/api`, `/uploads`, `/storage`, `/admin`, `/documentation`, `/openapi`, `/_health`, `content-manager`, `content-type-builder`, `users-permissions`, `i18n`, `email`
- Frontend SPA: tất cả route còn lại

## 7) Kiểm tra cô lập

```bash
docker network inspect cogi-app-network --format '{{.Name}} internal={{.Internal}}'
docker network inspect cogi-db-network --format '{{.Name}} internal={{.Internal}}'
```

Nếu `cogi-app-network` không internal, cần chuyển sang network internal trước khi test để giảm rủi ro gọi ra dịch vụ production ngoài ý muốn.
