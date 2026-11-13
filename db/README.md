# Database migrations (Flyway)

Flyway là nơi **duy nhất** thay đổi schema. Backend (TypeORM) chạy với `synchronize: false` và không tự tạo/sửa bảng.

## Quy ước đặt tên

| Loại                        | Mẫu                  | Ví dụ                                      |
| --------------------------- | -------------------- | ------------------------------------------ |
| Versioned                   | `V{số}__{mo_ta}.sql` | `V1__init.sql`, `V2__add_preset_index.sql` |
| Repeatable (view, function) | `R__{mo_ta}.sql`     | `R__preset_summary_view.sql`               |

- Hai dấu gạch dưới `__` ngăn cách version và mô tả; mô tả dùng `snake_case`.
- **Không bao giờ sửa file migration đã chạy** (Flyway sẽ báo lỗi checksum). Mọi thay đổi → tạo file version mới.
- Mỗi migration nên nhỏ, một mục đích.

## Lệnh

```bash
pnpm db:up        # chạy postgres + flyway (migrate)
pnpm db:migrate   # chạy migrate
pnpm db:info      # xem trạng thái các migration
pnpm db:reset     # DEV ONLY: xóa volume Postgres rồi migrate lại
```
