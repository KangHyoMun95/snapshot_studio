# Snapshot Studio

Chọn một **snap**, nhập dữ liệu ở form bên trái, xem preview bên phải rồi xuất thành ảnh (PNG/JPG/WebP) giả lập ảnh chụp màn hình của một ứng dụng nội bộ trên PC hoặc điện thoại.

Mỗi snap gồm một thư mục template HTML (`index.html` + CSS, ảnh, font) và một form khai báo bằng JSON (render bằng Ant Design). Thêm snap mới chỉ cần thêm hai thứ đó, không viết code React — xem [`apps/web/snaps/README.md`](apps/web/snaps/README.md).

## Cấu trúc

```
apps/api        NestJS: auth (JWT cookie), preset, Swagger tại /docs
apps/web        Next.js + Ant Design: side menu chọn snap theo cây PC/Mobile, editor, renderer, xuất ảnh
  snaps/forms       <snap-id>.json      khai báo form
  snaps/templates   <snap-id>/index.html + css/ img/ fonts/   source HTML của snap
packages/shared @snapshot/shared: zod schema + type dùng chung giữa api và web
db/             SQL migration cho Flyway (xem db/README.md)
```

## Yêu cầu

- Node 22 (`.nvmrc`), pnpm 10, Docker (Postgres + Flyway)

## Chạy dev

```bash
cp .env.example .env                       # chỉnh JWT_SECRET, mật khẩu Postgres...
cp apps/api/.env.example apps/api/.env     # DATABASE_URL, JWT_SECRET khớp với .env gốc
cp apps/web/.env.example apps/web/.env.local
pnpm install
pnpm db:up                                 # Postgres + Flyway migrate
pnpm dev                                   # shared (watch) + snaps:gen (watch) + api + web
```

- Web: http://localhost:3000 · API: http://localhost:3001 · Swagger: http://localhost:3001/docs
- Postgres mặc định ở cổng `POSTGRES_PORT` (5433) để không đụng Postgres khác.

## Chạy toàn bộ bằng Docker

```bash
docker compose --profile app up --build
```

Flyway migrate xong (`service_completed_successfully`) thì `api` mới khởi động. `NEXT_PUBLIC_API_URL` được nhúng vào bundle web **lúc build** và là địa chỉ API mà trình duyệt gọi tới; đổi giá trị thì phải build lại.

## Lệnh thường dùng

| Lệnh                                         | Tác dụng                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm build`                                 | build shared rồi api, web                                                   |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | kiểm tra chung                                                              |
| `pnpm snaps:gen`                             | sinh `src/snaps/registry.generated.ts`, copy template sang `public/snaps/`  |
| `pnpm snaps:check`                           | kiểm tra mọi snap (placeholder, tài nguyên thiếu, `<script>`, URL ngoài...) |
| `pnpm check`                                 | lint + typecheck + test + snaps:check (dùng trong CI)                       |
| `pnpm db:up / db:migrate / db:info`          | Postgres + Flyway                                                           |
| `pnpm db:reset`                              | **xóa** volume Postgres rồi migrate lại (chỉ dùng ở dev)                    |
| `pnpm db:test:setup`                         | tạo DB `snapshot_test` để chạy e2e của api                                  |

`registry.generated.ts` và `public/snaps/` **được gitignore**: nó được sinh trước `dev`, `build`, `typecheck`, `test` (script `pre*` của `apps/web`) và trong Dockerfile. Sau khi clone, `pnpm install && pnpm snaps:gen` là đủ.

## Kiến trúc ngắn gọn

- **Contract duy nhất**: DTO/schema request–response nằm ở `@snapshot/shared` (zod). Api validate bằng `nestjs-zod`, web dùng lại cùng schema để validate form login/lưu mẫu và parse response. Lỗi validation trả về `fieldErrors` và được map vào đúng ô của form.
- **Flyway là nơi duy nhất đổi schema DB**; TypeORM `synchronize: false`.
- **Renderer** (`apps/web/src/renderer`): `bind(doc, data)` thuần, không dùng `innerHTML`; preview là `<iframe src="/snaps/<id>/index.html?v=<hash>" sandbox="allow-same-origin">` (không script; cùng origin nên đường dẫn tương đối của template hoạt động). Khi dữ liệu đổi chỉ thay `<body>` bằng bản gốc đã bind lại — iframe không reload nên không nháy.
- **Form builder** (`apps/web/src/form-builder`): sinh Antd form, `rules`, giá trị mặc định và zod schema từ form JSON. Thêm loại field mới bằng `registerKind` (validate) + `registerControl` (component).
- **Xuất ảnh**: đợi stylesheet, ảnh và font tải xong rồi `html-to-image` chụp `documentElement` trong iframe ở kích thước gốc viewport (không bị ảnh hưởng bởi zoom hiển thị).
