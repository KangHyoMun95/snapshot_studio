"""
Xoá chữ khỏi ảnh chụp màn hình — 2 bước.
transfer.jpeg
Bước 1: detect, khoanh vùng và đánh số
    python remove_text.py detect anh.png
    -> anh_boxes.png  (ảnh có khung + số index để xem)
    -> anh_boxes.json (toạ độ các box)

(Tuỳ chọn) Khoanh thêm vùng OCR bỏ sót bằng chuột (cửa sổ hiện ảnh, kéo chuột, Enter lưu, Esc xong):
    python remove_text.py pick anh.png --scale 2      # --scale phóng to cho dễ khoanh chữ nhỏ

(Tuỳ chọn) Chỉnh box rồi xem lại anh_boxes.png — lưu thẳng vào anh_boxes.json:
    python remove_text.py edit anh.png --set 3=70,290,600,70     # đặt lại toạ độ x,y,w,h
    python remove_text.py edit anh.png --grow 3=8                # nới 8px mọi phía (âm = thu nhỏ)
    python remove_text.py edit anh.png --grow 3=0,5,20,5         # nới trái,trên,phải,dưới
    python remove_text.py edit anh.png --move 3=-10,4            # dời dx,dy
    python remove_text.py edit anh.png --new 40,630,200,50       # thêm box mới (được đánh số tiếp)
    python remove_text.py edit anh.png --del 2,5-7               # bỏ box khỏi danh sách
    python remove_text.py edit anh.png                           # chỉ vẽ lại ảnh boxes

Bước 2: chọn index để xoá
    python remove_text.py remove anh.png ket_qua.png --ids 1,3,5-7
    python remove_text.py remove anh.png ket_qua.png --ids all
    python remove_text.py remove anh.png ket_qua.png              # không có --ids -> hỏi nhập tay
    # thêm vùng OCR bỏ sót (x,y,w,h — xem toạ độ bằng Paint/Photoshop):
    python remove_text.py remove anh.png ket_qua.png --ids 2 --add 120,340,200,40 --add 600,80,90,30
    # chữ nhiều màu/hiệu ứng mà mask sát bị sót -> xoá nguyên khung:
    python remove_text.py remove anh.png ket_qua.png --ids 1,2 --box-ids 2

Cài đặt: xem requirements.txt
"""
import argparse
import json
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

TOL = 60          # dung sai màu khi bắt pixel chữ (mask theo màu)
MODE = "auto"     # auto | color | box  (xem --mode)
THR = 22          # pixel lệch khỏi nền > THR (0-255) thì coi là chữ; giảm nếu còn sót, tăng nếu mask lan vào hoạ tiết
# Ngưỡng detect: min_size nhỏ + mag_ratio lớn để bắt cả chữ/số đứng một mình cỡ ~15-20px
OCR_PARAMS = dict(min_size=5, mag_ratio=2.0, text_threshold=0.4, low_text=0.25)
RING = 3          # độ dày viền (px) ngoài box dùng để lấy màu nền
RING_THR = 32     # pixel cách mọi màu nền > RING_THR thì coi là chữ/hình; giảm nếu còn sót vệt mờ
MARGIN = 10       # nới vùng xét ra ngoài box để bắt bóng đổ / glow
DILATE_ITERS = 3  # nới mask (kernel 5x5) để ăn hết viền antialias / viền chữ
PAD = 4           # nới box thêm vài px


def stem(path):
    return os.path.splitext(path)[0]


# ---------------------------------------------------------------- Bước 1
def detect(src):
    import easyocr
    img = cv2.imread(src)
    reader = easyocr.Reader(["vi", "en"], gpu=False)
    # ngưỡng thấp hơn mặc định để bắt cả chữ mờ / chữ nhỏ (chấp nhận thêm box thừa, bước 2 sẽ chọn)
    results = reader.readtext(img, **OCR_PARAMS)

    boxes = []
    for i, (bbox, text, conf) in enumerate(results, 1):
        x, y, w, h = cv2.boundingRect(np.array(bbox, dtype=np.int32))
        boxes.append({"id": i, "x": int(x), "y": int(y), "w": int(w), "h": int(h),
                      "text": text, "conf": round(float(conf), 2)})
        print(f"[{i:>2}] {x},{y},{w},{h}  ({conf:.2f})  {text}")

    with open(stem(src) + "_boxes.json", "w", encoding="utf-8") as f:
        json.dump(boxes, f, ensure_ascii=False, indent=2)
    draw_boxes(img, boxes).save(stem(src) + "_boxes.png")
    print(f"\n{len(boxes)} box -> {stem(src)}_boxes.png / _boxes.json")


def draw_boxes(img, boxes):
    pil = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
    d = ImageDraw.Draw(pil)
    size = max(18, img.shape[0] // 30)
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", size)
    except OSError:
        font = ImageFont.load_default()
    for b in boxes:
        x, y, w, h = b["x"], b["y"], b["w"], b["h"]
        color = (0, 200, 255) if b.get("manual") else (255, 40, 40)
        d.rectangle([x, y, x + w, y + h], outline=color, width=3)
        label = str(b["id"])
        tw, th = d.textbbox((0, 0), label, font=font)[2:]
        ly = y - th - 6 if y - th - 6 >= 0 else y + h + 2   # nhãn đặt trên box, sát mép thì đặt dưới
        d.rectangle([x, ly, x + tw + 8, ly + th + 6], fill=color)
        d.text((x + 4, ly + 2), label, font=font, fill=(255, 255, 255))
    return pil


# ---------------------------------------------------------------- Chỉnh box
def _kv(s):
    """'3=10,20' -> (3, [10, 20])"""
    k, v = s.split("=")
    return int(k), [int(n) for n in v.split(",")]


def edit(src, sets, grows, moves, news, dels):
    jpath = stem(src) + "_boxes.json"
    boxes = json.load(open(jpath, encoding="utf-8")) if os.path.exists(jpath) else []
    by_id = {b["id"]: b for b in boxes}

    def get(i):
        if i not in by_id:
            raise SystemExit(f"Không có index {i}")
        return by_id[i]

    for s in sets:                      # đặt lại toạ độ: 3=x,y,w,h
        i, (x, y, w, h) = _kv(s)
        get(i).update(x=x, y=y, w=w, h=h)
    for s in grows:                     # nới/thu: 3=10 (mọi phía) | 3=dx,dy | 3=trái,trên,phải,dưới
        i, v = _kv(s)
        l, t, r, btm = {1: v * 4, 2: v * 2, 4: v}[len(v)]
        b = get(i)
        b.update(x=b["x"] - l, y=b["y"] - t, w=b["w"] + l + r, h=b["h"] + t + btm)
    for s in moves:                     # dời: 3=dx,dy
        i, (dx, dy) = _kv(s)
        b = get(i)
        b.update(x=b["x"] + dx, y=b["y"] + dy)
    for s in news:                      # thêm box mới: x,y,w,h
        x, y, w, h = map(int, s.split(","))
        nid = max(by_id, default=0) + 1
        by_id[nid] = {"id": nid, "x": x, "y": y, "w": w, "h": h, "text": "", "manual": True}
        boxes.append(by_id[nid])
        print(f"Thêm box [{nid}]")
    if dels:                            # xoá box khỏi danh sách: 2,5-7
        drop = parse_ids(dels, list(by_id))
        boxes = [b for b in boxes if b["id"] not in drop]

    img = cv2.imread(src)
    H, W = img.shape[:2]
    for b in boxes:                     # kẹp trong ảnh
        b["x"], b["y"] = max(0, b["x"]), max(0, b["y"])
        b["w"], b["h"] = max(1, min(b["w"], W - b["x"])), max(1, min(b["h"], H - b["y"]))
        print(f"[{b['id']:>2}] {b['x']},{b['y']},{b['w']},{b['h']}  {b.get('text', '')}")
    with open(jpath, "w", encoding="utf-8") as f:
        json.dump(boxes, f, ensure_ascii=False, indent=2)
    draw_boxes(img, boxes).save(stem(src) + "_boxes.png")
    print(f"-> {stem(src)}_boxes.png")


def pick(src, scale):
    """Kéo chuột khoanh thêm vùng trên ảnh boxes; Enter/Space lưu 1 vùng, Esc kết thúc."""
    jpath = stem(src) + "_boxes.json"
    boxes = json.load(open(jpath, encoding="utf-8")) if os.path.exists(jpath) else []
    img = cv2.imread(src)
    view = cv2.cvtColor(np.array(draw_boxes(img, boxes)), cv2.COLOR_RGB2BGR)
    if scale != 1:   # phóng to để khoanh chính xác chữ nhỏ
        view = cv2.resize(view, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)
    print("Kéo chuột khoanh vùng -> Enter/Space để lưu vùng đó -> khoanh tiếp... -> Esc để kết thúc")
    try:
        rois = cv2.selectROIs("pick: Enter = luu vung, Esc = xong", view, showCrosshair=False)
    except cv2.error:
        raise SystemExit("OpenCV đang là bản headless (không mở được cửa sổ). Sửa bằng:\n"
                         "  pip uninstall -y opencv-python-headless opencv-python\n"
                         "  pip install opencv-python")
    cv2.destroyAllWindows()
    nid = max((b["id"] for b in boxes), default=0) + 1
    for (x, y, w, h) in (rois if len(rois) else []):
        b = {"id": nid, "x": int(x / scale), "y": int(y / scale),
             "w": max(1, int(round(w / scale))), "h": max(1, int(round(h / scale))),
             "text": "", "manual": True}
        boxes.append(b)
        print(f"Thêm box [{nid}] {b['x']},{b['y']},{b['w']},{b['h']}")
        nid += 1
    with open(jpath, "w", encoding="utf-8") as f:
        json.dump(boxes, f, ensure_ascii=False, indent=2)
    draw_boxes(img, boxes).save(stem(src) + "_boxes.png")
    print(f"-> {stem(src)}_boxes.png")


# ---------------------------------------------------------------- Bước 2
def parse_ids(s, all_ids):
    s = s.strip().lower()
    if s in ("all", "*"):
        return set(all_ids)
    out = set()
    for part in s.replace(" ", ",").split(","):
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-")
            out.update(range(int(a), int(b) + 1))
        else:
            out.add(int(part))
    bad = out - set(all_ids)
    if bad:
        print(f"Bỏ qua index không tồn tại: {sorted(bad)}")
    return out & set(all_ids)


def _fit_background(roi, known):
    """Ước lượng nền bằng mặt cong bậc 2 (mỗi kênh màu) fit trên các pixel 'known'.
    Nền gradient / nhiều màu được nội suy mượt vào vùng có chữ."""
    h, w = known.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    xx, yy = xx / max(w, 1), yy / max(h, 1)
    A = np.stack([np.ones_like(xx), xx, yy, xx * xx, xx * yy, yy * yy], -1)
    Ak = A[known]
    bg = np.empty(roi.shape, np.float32)
    for c in range(3):
        coef, *_ = np.linalg.lstsq(Ak, roi[..., c][known].astype(np.float32), rcond=None)
        bg[..., c] = A @ coef
    return bg


def _color_mask(roi):
    """Mask theo màu chữ (cách cũ): Otsu tách 2 cụm màu, cụm < 45% box là chữ."""
    m = np.zeros(roi.shape[:2], np.uint8)
    g = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    _, fg = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    for c in (fg, 255 - fg):            # chữ có thể có fill + viền khác màu
        if not c.any():
            continue
        col = np.median(roi[c > 0], axis=0)
        cand = np.linalg.norm(roi.astype(int) - col, axis=2) < TOL
        if cand.mean() < 0.45:
            m |= (cand * 255).astype(np.uint8)
    return m


def _diff_mask(roi, max_dirty=0.10):
    """Mask pixel lệch khỏi nền ước lượng. Trả None nếu viền quanh box không phải nền sạch
    (có đường kẻ, nút, icon, chữ khác...) -> ước lượng nền không đáng tin."""
    known = np.zeros(roi.shape[:2], bool)
    known[:4, :] = known[-4:, :] = known[:, :4] = known[:, -4:] = True
    bg = _fit_background(roi, known)
    for _ in range(2):                  # fit lại, bỏ các pixel viền lệch mạnh (outlier)
        res = np.abs(roi.astype(np.float32) - bg).max(2)
        keep = known & (res < THR)
        if keep.sum() < 0.5 * known.sum():
            return None
        bg = _fit_background(roi, keep)
    res = np.abs(roi.astype(np.float32) - bg).max(2)
    if (res[known] > THR).mean() > max_dirty:  # viền không khớp nền -> bỏ
        return None
    return (res > THR).astype(np.uint8) * 255


def _ring_mask(img, b, text_cols=None):
    """Pixel trong box KHÁC mọi màu nền lấy từ viền ngay ngoài box.
    Bắt được chữ nhiều màu / chữ + icon / viền antialias; nét UI cắt qua viền box được coi là nền nên giữ lại."""
    H, W = img.shape[:2]
    r = PAD + RING
    x0, y0 = max(b["x"] - r, 0), max(b["y"] - r, 0)
    x1, y1 = min(b["x"] + b["w"] + r, W), min(b["y"] + b["h"] + r, H)
    roi = img[y0:y1, x0:x1].astype(np.float32)
    ring = np.zeros(roi.shape[:2], bool)
    ring[:RING, :] = ring[-RING:, :] = ring[:, :RING] = ring[:, -RING:] = True
    px = roi[ring]
    k = min(6, len(px))
    _, lab, cen = cv2.kmeans(px, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0),
                             3, cv2.KMEANS_PP_CENTERS)
    cnt = np.bincount(lab.ravel(), minlength=k)
    cen = cen[cnt >= 0.03 * len(px)]           # cụm quá nhỏ (chữ lấn ra viền) không tính là nền
    if text_cols is not None and len(text_cols) and len(cen):
        # màu viền trùng màu chữ trong box = chữ dòng bên cạnh lấn vào, không phải nền
        dt = np.linalg.norm(cen[:, None, :] - text_cols[None].astype(np.float32), axis=2).min(1)
        cen = cen[dt > 40]
    if not len(cen):
        cen = np.empty((0, 3), np.float32)
    d = (np.min(np.linalg.norm(roi[:, :, None, :] - cen[None, None], axis=3), axis=2)
         if len(cen) else np.full(roi.shape[:2], 1e9, np.float32))
    # nền gradient: cho phép thêm "nền nội suy" từ viền
    bg = _fit_background(roi, ring)
    d = np.minimum(d, np.abs(roi - bg).max(2) * 1.15)
    m = (d > RING_THR).astype(np.uint8) * 255
    m[ring] = 0
    out = np.zeros((H, W), np.uint8)
    out[y0:y1, x0:x1] = m
    return out


def box_mask(img, b, use_box):
    H, W = img.shape[:2]
    m = np.zeros((H, W), np.uint8)
    if use_box or MODE == "box":
        m[max(b["y"] - PAD, 0):b["y"] + b["h"] + PAD, max(b["x"] - PAD, 0):b["x"] + b["w"] + PAD] = 255
        return m
    mg = max(MARGIN, int(b["h"] * 0.25)) if MODE != "color" else PAD
    x0, y0 = max(b["x"] - mg, 0), max(b["y"] - mg, 0)
    x1, y1 = min(b["x"] + b["w"] + mg, W), min(b["y"] + b["h"] + mg, H)
    roi = img[y0:y1, x0:x1]
    # 1) mask theo màu, chỉ trong box gốc (+PAD)
    cm = np.zeros(roi.shape[:2], np.uint8)
    bx0, by0 = max(b["x"] - PAD, 0) - x0, max(b["y"] - PAD, 0) - y0
    bx1, by1 = min(b["x"] + b["w"] + PAD, W) - x0, min(b["y"] + b["h"] + PAD, H) - y0
    cm[by0:by1, bx0:bx1] = _color_mask(roi[by0:by1, bx0:bx1])
    tm = cm
    b["_mode"] = "color"
    if MODE == "auto":
        # 2) ưu tiên mask "khác màu nền quanh box": không bắt nhầm nét UI cùng màu chữ
        tc = None
        if cm.any():                    # vài màu chữ đại diện (lấy mẫu từ mask theo màu)
            p = roi[cm > 0].astype(np.float32)
            k = min(3, len(p))
            _, _, tc = cv2.kmeans(p, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0),
                                  2, cv2.KMEANS_PP_CENTERS)
        rm = _ring_mask(img, b, tc)[y0:y1, x0:x1]
        if rm.any():
            tm, b["_mode"] = rm, "ring"
        # 3) cộng bóng đổ / glow sát nét chữ nếu nền quanh box sạch
        dm = _diff_mask(roi, 0.03 if b["_mode"] == "ring" else 0.10) if tm.any() else None
        if dm is not None:
            near = cv2.dilate(tm, np.ones((2 * mg + 1, 2 * mg + 1), np.uint8))
            tm = tm | (dm & near)
            b["_mode"] += "+diff"
        tm = cv2.morphologyEx(tm, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    if not tm.any():                    # không tách được chữ -> xoá nguyên khung
        tm[by0:by1, bx0:bx1] = 255
        b["_mode"] = "box"
    m[y0:y1, x0:x1] = tm
    return m


def remove(src, dst, ids, adds, box_ids, all_box):
    img = cv2.imread(src)
    jpath = stem(src) + "_boxes.json"
    boxes = json.load(open(jpath, encoding="utf-8")) if os.path.exists(jpath) else []
    if not boxes and not adds:
        raise SystemExit("Chưa có box. Chạy bước 1 (detect) hoặc dùng --add x,y,w,h")

    all_ids = [b["id"] for b in boxes]
    if ids is None and boxes:
        ids = input(f"Nhập index cần xoá (vd 1,3,5-7 | all) [{min(all_ids)}-{max(all_ids)}]: ")
    chosen = parse_ids(ids or "", all_ids)
    box_only = parse_ids(box_ids, all_ids) if box_ids else set()
    sel = [b for b in boxes if b["id"] in chosen]

    next_id = max(all_ids, default=0) + 1
    for a in adds:   # vùng nhập tay: luôn xoá nguyên khung
        x, y, w, h = map(int, a.split(","))
        sel.append({"id": next_id, "x": x, "y": y, "w": w, "h": h, "manual": True})
        next_id += 1
    if not sel:
        raise SystemExit("Không có vùng nào được chọn.")

    mask = np.zeros(img.shape[:2], np.uint8)
    for b in sel:
        mask |= box_mask(img, b, all_box or b.get("manual") or b["id"] in box_only)
    mask = cv2.dilate(mask, np.ones((5, 5), np.uint8), iterations=DILATE_ITERS)
    cv2.imwrite(stem(dst) + "_mask.png", mask)
    draw_boxes(img, sel).save(stem(dst) + "_selected.png")   # để kiểm tra đã chọn đúng chưa

    from simple_lama_inpainting import SimpleLama
    out = SimpleLama()(Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)),
                       Image.fromarray(mask).convert("L"))
    Image.fromarray(np.array(out)[:img.shape[0], :img.shape[1]]).save(dst)
    print(f"Đã xoá {len(sel)} vùng -> {dst}")
    print("  " + "  ".join(f"[{b['id']}]{b.get('_mode', 'box')}" for b in sel))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Xoá chữ khỏi ảnh (2 bước)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p1 = sub.add_parser("detect", help="Bước 1: khoanh vùng + đánh số")
    p1.add_argument("src")
    p2 = sub.add_parser("remove", help="Bước 2: xoá theo index")
    p2.add_argument("src")
    p2.add_argument("dst")
    p2.add_argument("--ids", help="vd: 1,3,5-7 hoặc all. Bỏ trống -> hỏi nhập tay")
    p2.add_argument("--add", action="append", default=[], metavar="x,y,w,h",
                    help="thêm vùng tự khoanh (dùng nhiều lần được)")
    p2.add_argument("--box-ids", help="các index xoá nguyên khung thay vì mask sát chữ")
    p2.add_argument("--box", action="store_true", help="xoá nguyên khung cho tất cả")
    p2.add_argument("--mode", choices=["auto", "color", "box"],
                    help="auto (mặc định): màu chữ + bóng đổ/glow nếu nền quanh chữ sạch; "
                         "color: chỉ theo màu chữ (như bản trước); box: xoá nguyên khung")
    p2.add_argument("--ring-thr", type=int, help=f"ngưỡng khác màu nền (mặc định {RING_THR}); giảm nếu còn vệt mờ")
    p2.add_argument("--thr", type=int, help=f"ngưỡng lệch nền (mặc định {THR}); giảm nếu còn sót chữ mờ")
    p2.add_argument("--dilate", type=int, help=f"số lần nới mask 5x5 (mặc định {DILATE_ITERS})")
    p2.add_argument("--margin", type=int, help=f"px nới ra ngoài box cho bóng đổ/glow (mặc định {MARGIN})")
    p3 = sub.add_parser("edit", help="Chỉnh box rồi vẽ lại _boxes.png (không tham số = chỉ vẽ lại)")
    p3.add_argument("src")
    p3.add_argument("--set", action="append", default=[], metavar="ID=x,y,w,h")
    p3.add_argument("--grow", action="append", default=[], metavar="ID=px|dx,dy|l,t,r,b",
                    help="số âm để thu nhỏ")
    p3.add_argument("--move", action="append", default=[], metavar="ID=dx,dy")
    p3.add_argument("--new", action="append", default=[], metavar="x,y,w,h")
    p3.add_argument("--del", dest="dels", metavar="IDS", help="vd: 2,5-7")
    p4 = sub.add_parser("pick", help="Kéo chuột khoanh thêm vùng OCR bỏ sót (cần màn hình)")
    p4.add_argument("src")
    p4.add_argument("--scale", type=float, default=1.0, help="phóng to ảnh khi khoanh, vd 2")
    a = ap.parse_args()
    if a.cmd == "detect":
        detect(a.src)
    elif a.cmd == "pick":
        pick(a.src, a.scale)
    elif a.cmd == "edit":
        edit(a.src, a.set, a.grow, a.move, a.new, a.dels)
    else:
        MODE = a.mode or MODE
        RING_THR = a.ring_thr if a.ring_thr is not None else RING_THR
        THR = a.thr if a.thr is not None else THR
        DILATE_ITERS = a.dilate if a.dilate is not None else DILATE_ITERS
        MARGIN = a.margin if a.margin is not None else MARGIN
        remove(a.src, a.dst, a.ids, a.add, a.box_ids, a.box)
