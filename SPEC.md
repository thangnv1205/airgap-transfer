# AirGap Transfer — Spec

Truyền file giữa hai thiết bị **không dùng bất kỳ kết nối có dây hay không dây nào** (không Wi-Fi, Bluetooth, NFC, USB, Internet).
Kênh truyền: **quang học** — máy gửi hiển thị chuỗi mã QR động trên màn hình, máy nhận quét bằng camera.

## Nguyên tắc
- Web app TypeScript + Vite, **chạy 100% offline**: không CDN, không request mạng lúc chạy. Mọi thư viện được bundle.
- Hai bản build: (1) PWA có service worker (cài một lần, sau đó offline), (2) **một file HTML duy nhất** (`dist-single/airgap.html`, dùng `vite-plugin-singlefile`) mở được trực tiếp.
- Thư viện cho phép: `qrcode` (sinh QR), `jsqr` (giải mã QR), `vite`, `vite-plugin-singlefile`, `vitest`, `typescript`. Không thêm dependency khác nếu không thật cần.
- Code tách lớp: `src/core/` (thuần, không DOM — test được trên Node) và `src/ui/`.

## Giao thức (src/core)
1. **Chuẩn bị**: đọc file → nén tuỳ chọn (`CompressionStream('deflate-raw')` nếu có và nhỏ hơn) → tính SHA-256 → chia thành K block cỡ `blockSize` byte (mặc định 400, cấu hình được; block cuối đệm 0).
2. **Fountain code (Luby Transform)**: mỗi frame mang một "droplet" = XOR của d block nguồn, d và tập block chọn bằng PRNG xác định (xorshift32/mulberry32) seed theo `seed` của frame, phân phối **Robust Soliton** (c≈0.1, δ≈0.05). Bộ nhận giải bằng belief-propagation (peeling). Người nhận có thể bắt đầu quét giữa chừng, bỏ lỡ frame tuỳ ý — chỉ cần ~K·1.05–1.2 frame bất kỳ.
3. **Frame nhị phân** (sau đó base-encode nếu cần cho QR byte mode — ưu tiên đưa thẳng bytes vào QR byte mode):
   - magic `0xA6` (1B), version (1B), type (1B: 0=meta, 1=data)
   - transferId (4B, random), seed (4B), K (4B), blockSize (2B)
   - payload
   - CRC32 của toàn frame (4B) — frame sai CRC bị bỏ.
   - Frame **meta** (phát xen kẽ, ví dụ 1/10 frame): tên file (UTF-8), mime, kích thước gốc, kích thước sau nén, cờ nén, SHA-256 (32B).
4. **Hoàn tất**: ghép block → cắt đúng độ dài → giải nén → kiểm SHA-256 → cho tải file. Sai hash = báo lỗi.

## UI (src/ui)
- Màn hình chọn vai trò: **Gửi** / **Nhận**.
- **Gửi**: chọn file (hoặc kéo-thả, hoặc dán text), cấu hình FPS (mặc định 10), blockSize, mức sửa lỗi QR (L/M), kích thước QR. Hiển thị QR lớn, nền trắng, có quiet zone; số frame đã phát; ước tính thời gian. Phát vô hạn cho tới khi bấm Dừng.
- **Nhận**: mở camera sau (`facingMode: environment`), quét liên tục: dùng `BarcodeDetector` nếu trình duyệt hỗ trợ, ngược lại `jsQR` chạy trong **Web Worker**. Hiển thị tên/kích thước file khi có meta, thanh tiến độ (block đã giải / K), tốc độ, frame lỗi. Khi xong: nút tải file + trạng thái kiểm SHA-256.
- Giao diện đơn giản, responsive, dùng tốt trên điện thoại. Văn bản tiếng Việt.

## Kiểm thử (bắt buộc)
- `vitest` unit test cho: PRNG xác định, Robust Soliton, encode/decode frame + CRC, LT decoder với mất ngẫu nhiên 30% frame và thứ tự xáo trộn, file kích thước 0 / 1 byte / không chia hết blockSize / ~1 MB.
- Test end-to-end trên Node: sinh QR bằng `qrcode` → raster ra mảng RGBA → giải bằng `jsqr` → đưa vào decoder → so khớp byte-for-byte và SHA-256.
- `npm run build` và `npm test` phải pass, `tsc --noEmit` không lỗi.

## Giai đoạn mở rộng (không làm trừ khi được yêu cầu)
- Kênh âm thanh (acoustic modem) cho dữ liệu nhỏ khi không có camera.
- Kênh hai chiều (máy nhận hiển thị QR "đã nhận block X" để máy gửi bỏ qua).
