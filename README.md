# AirGap Transfer

Truyền file giữa hai thiết bị **không dùng bất kỳ kết nối nào** (không Wi-Fi, Bluetooth, NFC, USB, Internet). Kênh truyền là **quang học**: máy gửi hiển thị chuỗi mã QR động trên màn hình, máy nhận quét bằng camera.

## Nguyên lý

- **Chuẩn bị**: đọc file → nén tuỳ chọn (`deflate-raw` nếu có và nhỏ hơn) → tính SHA-256 → chia thành các block cỡ `blockSize` (mặc định 400 byte).
- **Mã nguồn fountain (LT)**: mỗi frame là một "droplet" = XOR của các block nguồn được chọn bởi PRNG (mulberry32) seed theo frame, phân phối Robust Soliton. Máy nhận giải bằng belief-propagation (peeling). Bắt đầu quét giữa chừng, bỏ lỡ frame tuỳ ý — chỉ cần khoảng `K × 1.05–1.2` frame bất kỳ.
- **Frame nhị phân**: magic `0xA6`, phiên bản, loại (meta/data), `transferId`, `seed`, `K`, `blockSize`, payload, CRC-32. Frame meta (xen kẽ 1/10) chứa tên file, mime, kích thước, SHA-256.
- **Hoàn tất**: ghép block → cắt đúng độ dài → giải nén → kiểm tra SHA-256 → tải file. Sai hash = báo lỗi.

Thư viện cho phép: `qrcode` (sinh QR), `jsqr` (giải mã), `vite`, `vite-plugin-singlefile`, `vitest`, `typescript`. Chạy 100% offline, không CDN.

## Cách chạy

Yêu cầu Node.js (đã có `node_modules`).

```bash
npm run typecheck   # kiểm tra kiểu TypeScript
npm run test        # chạy vitest (33 test core)
npm run dev         # chạy dev server (http://localhost:5173)
npm run build       # build PWA vào dist/
npm run build:single# build một file HTML duy nhất dist-single/airgap.html
npm run preview     # xem bản build dist/
```

## Cách dùng trên 2 thiết bị

1. Mở app trên cả hai thiết bị (cùng URL localhost, hoặc cài PWA, hoặc mở `dist-single/airgap.html`).
2. Máy A chọn **Gửi file**: chọn file (hoặc kéo-thả, hoặc dán văn bản → gửi như `text.txt`), cấu hình FPS, blockSize, mức ECC. Máy hiển thị QR động.
3. Máy B chọn **Nhận file**: cho phép quyền camera, quét màn hình máy A. Hiện tên/kích thước file, thanh tiến độ, tốc độ quét.
4. Khi xong: hiện "✅ SHA-256 khớp" hoặc "❌", bấm **Tải về** để lưu file.

### Lưu ý camera
Camera yêu cầu **bối cảnh bảo mật (secure context)**: `localhost` hoặc `https`. Mở trực tiếp `file://` có thể bị chặn tùy trình duyệt. Nếu không có camera hoặc bị từ chối quyền, app hiện báo lỗi tiếng Việt rõ ràng.

### Mẹo tăng tốc
- Tăng `blockSize` (200–1000) và FPS (tối đa 30).
- Tăng độ sáng màn hình, giữ máy ổn định, tránh ánh sáng hiện lên màn hình khi quét.
- Tốc độ thực tế khoảng vài KB/s (giới hạn của kênh quang học + camera).

## Bản build

- `dist/`: PWA có service worker (cache-first, cài một lần dùng offline).
- `dist-single/airgap.html`: một file duy nhất, mở được ngay, không cần manifest/service worker.

## Cấu trúc

- `src/core/` — lớp lõi thuần (không DOM, test được trên Node): PRNG, Soliton, khung dữ liệu, LT encoder/decoder, chuẩn bị/phục hồi file, mã QR.
- `src/ui/` — giao diện: `app.ts` (chọn vai trò), `sender.ts`, `receiver.ts`, `qr-worker.ts` (giải mã QR trong web worker), `style.css`.
- `tests/core.test.ts` — unit test + end-to-end qua QR thật.
