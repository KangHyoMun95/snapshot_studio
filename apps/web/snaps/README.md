# Thêm snap mới

Một snap = một file form JSON và một **thư mục template** cùng tên (`<snap-id>`):

```
apps/web/snaps/forms/<snap-id>.json          khai báo form (Ant Design)
apps/web/snaps/templates/<snap-id>/          source HTML tĩnh của snap
  index.html                                 bắt buộc
  css/style.css                              CSS (tên và thư mục con tùy ý)
  img/logo.svg                               ảnh
  fonts/inter.woff2                          font
```

Không cần sửa code TypeScript. Các bước:

1. Tạo `forms/<snap-id>.json` (có `"id": "<snap-id>"`, đúng bằng tên file).
2. Tạo thư mục `templates/<snap-id>/` với `index.html` và các tài nguyên.
3. `pnpm snaps:check` — báo lỗi kèm tên file và số dòng.
4. `pnpm snaps:gen` (hoặc để `pnpm dev` tự chạy ở chế độ watch) rồi mở `/pc/<snap-id>` (snap `desktop`) hoặc `/mobile/<snap-id>` (snap `mobile`).

Quan hệ form ↔ template là 1-1. Bản mobile và PC của cùng một giao diện là hai snap riêng.

## Form JSON

```json
{
  "id": "excel-sheet-pc",
  "name": "Bảng tính (PC)",
  "description": "Ảnh chụp màn hình bảng tính trên PC",
  "device": "desktop",
  "viewport": { "width": 1440, "height": 900 },
  "version": 1,
  "fields": [ ... ],
  "computed": [{ "name": "total", "expr": "sum(rows, 'qty * price')" }]
}
```

- `device`: `desktop` | `mobile` — snap nằm dưới nhóm PC hoặc Mobile của menu bên trái. `viewport.height` có thể là `"auto"` khi chiều cao theo nội dung.
- Tăng `version` khi đổi cấu trúc dữ liệu; mẫu đã lưu ở version khác sẽ được kiểm tra lại với form hiện tại (hỏng thì báo và dùng mặc định).

### Vị trí trong menu (`menu`, tùy chọn)

```json
"menu": { "path": ["Kế toán", "Báo cáo"], "order": 10, "icon": "TableOutlined" }
```

Snap được chọn trực tiếp trong menu của Sider: `PC` / `Mobile` là menu cha, bên trong là các snap theo `device`. Không cần sửa code: thêm form JSON + thư mục template là snap tự xuất hiện (cây menu được `snaps:gen` sinh vào `registry.generated.ts`).

- `path`: các nhóm cha (SubMenu) nằm giữa PC/Mobile và snap, tối đa 5 cấp. Bỏ trống thì snap nằm thẳng dưới PC/Mobile. Nhóm **cùng tên ở cùng cấp** được gộp thành một.
- `order`: thứ tự trong cùng cấp, nhỏ trước (mặc định 0); cùng `order` thì theo tên. Thứ tự của một nhóm là `order` nhỏ nhất của các snap bên trong.
- `icon`: tên icon trong `@ant-design/icons` (vd `TableOutlined`). Tên không hợp lệ thì bỏ qua icon và `snaps:check` báo cảnh báo.
- `/pc` và `/mobile` chuyển tới snap đầu tiên theo thứ tự menu; nhóm chưa có snap thì hiện "Chưa có snap nào".

### Loại field

| `type`                                                         | Component Antd              | Dữ liệu                        |
| -------------------------------------------------------------- | --------------------------- | ------------------------------ |
| `text` / `textarea`                                            | `Input` / `Input.TextArea`  | chuỗi                          |
| `number`                                                       | `InputNumber`               | số                             |
| `date` / `time`                                                | `DatePicker` / `TimePicker` | `YYYY-MM-DD` / `HH:mm`         |
| `select` (có `options`, `mode: "multiple"` cho nhiều lựa chọn) | `Select`                    | giá trị / mảng giá trị         |
| `color`                                                        | `ColorPicker`               | `#rrggbb`                      |
| `checkbox`                                                     | `Switch`                    | boolean                        |
| `image`                                                        | `Upload`                    | data URL (không upload server) |
| `group` (`label`, `fields`)                                    | `Collapse`                  | không tạo cấp lồng             |
| `object` (`name`, `label`, `fields`)                           | `Card`                      | tạo cấp lồng (`customer.name`) |
| `table` (`name`, `columns`, `minRows`, `maxRows`, `default`)   | `Form.List` + `Table`       | mảng object                    |

`table`: thêm/xóa/nhân bản dòng, kéo thả sắp xếp, dán dữ liệu tab-separated copy từ Excel/Google Sheets (dán 20 dòng ra đúng 20 dòng). Cột là các field "lá" (không lồng `group`/`table`).

Thuộc tính chung: `name` (chữ/số/`_`), `label`, `help`, `placeholder`, `default`, và ràng buộc `required`, `min`, `max`, `minLength`, `maxLength`, `pattern`, `message` (thông báo lỗi tùy chỉnh). Antd `rules`, giá trị mặc định và zod schema (dùng khi lưu/nạp mẫu) đều được sinh từ các thuộc tính này.

### `computed`

Giá trị tính toán không đặt trong template mà khai báo ở `computed`. Biểu thức do parser riêng xử lý (không `eval`): số, chuỗi `'...'`, tham chiếu field, `+ - * / %`, so sánh, và các hàm `sum(arr[, 'biểu thức theo từng dòng'])`, `avg`, `count`, `min`, `max`, `round`, `abs`. Trường sau dùng được kết quả của trường trước.

## Template HTML

- `index.html` là một trang HTML tĩnh. CSS, ảnh, font đặt trong thư mục con và tham chiếu bằng **đường dẫn tương đối**: `<link href="css/style.css">`, `<img src="img/logo.svg">`, và trong CSS `url(../fonts/inter.woff2)` (tính từ vị trí file CSS).
- Không tham chiếu tài nguyên ngoài (`http://`, `https://`, `//`) và không dùng đường dẫn tuyệt đối (`/...`). Tham chiếu ra ngoài thư mục template (`../..`) cũng bị cấm. `data:` URL vẫn dùng được.
- Không có `<script>` và không có file `.js` (iframe không cho chạy script; `snaps:check` báo lỗi).
- `snaps:gen` copy thư mục sang `apps/web/public/snaps/<snap-id>/` (gitignore) và sinh `templateUrl` kèm hash nội dung (`?v=...`), nên sửa CSS/ảnh rồi tải lại trang là thấy ngay, không bị cache.
- Dùng `{path}` để tham chiếu field theo `name` (dot path: `{customer.name}`).

| Attribute                                   | Hành vi                                                                                                                                                                                                        |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-field="{path}"`                       | Thay `textContent`. Cho phép trộn chữ: `data-field="Tổng: {total} đ"`                                                                                                                                          |
| `data-field-<attr>="{path}"`                | Gán vào attribute, vd `data-field-src="{logo}"`. Không gán được `on*`, `style`, `srcdoc` và URL `javascript:`                                                                                                  |
| `data-style-<prop>="{path}"`                | Gán CSS inline, vd `data-style-background="{color}"`, `data-style-width="{w}px"`; custom property: `data-style---sel-row="{row}"`                                                                              |
| `data-repeat="{arrayPath}"`                 | Nhân bản phần tử theo từng phần tử mảng. Trong đó `{path}` tra theo item trước rồi tới dữ liệu gốc; `{$root.x}` tra thẳng gốc; `{$index}` (từ 0), `{$no}` (từ 1), `{$item}` (mảng giá trị đơn). Lồng nhau được |
| `data-if="{path}"` / `data-if-not="{path}"` | Xóa phần tử khi giá trị falsy / truthy (`false`, `0`, `''`, `[]`, `null`, `undefined`)                                                                                                                         |
| `data-format="<kind>"`                      | Định dạng giá trị của `data-field`: `number`, `currency` (VND), `percent`, `date`, `datetime`, `time` (`Intl`, `vi-VN`)                                                                                        |

```html
<table class="grid">
  <tr data-repeat="{rows}">
    <td data-field="{$no}"></td>
    <td data-field="{product}"></td>
    <td data-field="{qty}" data-format="number"></td>
    <td data-field="{price}" data-format="currency"></td>
  </tr>
  <tr data-if="{showTotal}">
    <td colspan="3">Tổng</td>
    <td data-field="{total}" data-format="currency"></td>
  </tr>
</table>
```

Quy tắc: giá trị luôn được gán dưới dạng text/attribute đã escape (không `innerHTML`); `undefined`/`null` hiển thị rỗng; mọi attribute điều khiển bị xóa khỏi HTML sau khi bind.

### Mẹo khi viết template

- Đặt kích thước cố định cho `html, body` đúng bằng `viewport` (xem hai snap mẫu).
- **Tránh CSS counter** (`counter()`) cho nội dung hiển thị: lúc xuất ảnh, pseudo-element với `content: counter(...)` không được giữ nguyên. Hãy dùng `data-field="{$no}"` hoặc số tĩnh.
- Muốn đổi style theo dữ liệu mà CSS không so sánh được (vd ô được chọn), truyền giá trị qua `data-style---var` / `data-field-data-xyz` rồi dùng `var(--...)` hoặc selector `[data-xyz="..."]` (xem `excel-sheet-pc/index.html`).

## `pnpm snaps:check`

Với mỗi snap, kiểm tra:

- **Lỗi** (exit code 1): form JSON sai schema / id khác tên file / thiếu cặp; `{path}` không có trong form (hoặc không phải cột của table đang `data-repeat`) — kèm số dòng; `data-repeat` không trỏ tới table/select nhiều lựa chọn; `data-format` sai; `computed` sai cú pháp hoặc tham chiếu không tồn tại; có `<script>` hoặc file `.js`; URL ngoài hoặc đường dẫn tuyệt đối; tài nguyên tham chiếu (`<link href>`, `<img src>`, `url(...)` trong CSS kể cả `@font-face`) không tồn tại trong thư mục template — kèm tên file và số dòng.
- **Cảnh báo** (không làm fail): `menu.icon` không phải icon của Ant Design; field khai báo nhưng không dùng trong template; văn bản có dạng `{placeholder}` nằm ngoài `data-field`; giá trị mặc định chưa hợp lệ.
