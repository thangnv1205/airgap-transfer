import { LTDecoder, restoreFile, toHex, type RestoredFile } from '../core/index.js';
import { formatBytes, formatDuration, formatNumber, h, icon, ICONS, screenHeader } from './dom.js';
import QrWorker from './qr-worker.ts?worker&inline';

/** Longest edge of the frame handed to the QR worker. */
const SCAN_EDGE = 800;

export function mountReceiver(container: HTMLElement, onBack: () => void): () => void {
  // ---------- state ----------
  let stream: MediaStream | null = null;
  let raf = 0;
  let worker: Worker | null = null;
  let dec = new LTDecoder();
  let busy = false;
  let finishing = false;
  let scansThisSecond = 0;
  let scanRate = 0;
  let lastRateAt = performance.now();
  let startedAt = 0;
  let blobUrl: string | null = null;
  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true })!;

  // ---------- view ----------
  const camSelect = h('select', { class: 'hidden', 'aria-label': 'Chọn camera', onchange: () => void startCamera(camSelect.value) });
  const notice = h('div', { class: 'notice hidden', role: 'alert' });

  const video = h('video', { playsInline: true, muted: true, autoplay: true });
  const vfPlaceholder = h('div', { class: 'vf-placeholder' }, 'Đang mở camera…');
  const viewfinder = h('div', { class: 'viewfinder' }, video, h('div', { class: 'reticle' }), vfPlaceholder);

  const statusText = h('span', { class: 'file-name' }, 'Hướng camera vào mã QR trên máy gửi');
  const statusPct = h('span', { class: 'num muted' });
  const meterFill = h('div');

  const stat = (label: string) => {
    const value = h('span', { class: 'num' }, '–');
    return { el: h('div', { class: 'stat' }, h('span', { class: 'label' }, label), value), value };
  };
  const sBlocks = stat('Khối');
  const sFrames = stat('Khung hợp lệ');
  const sErrors = stat('Khung lỗi');
  const sRate = stat('Quét / giây');

  // Right column while scanning: status, progress and counters.
  const scanView = h(
    'div',
    { class: 'scan-side' },
    h('span', { class: 'label' }, 'Tiến độ'),
    h('div', { class: 'status-line', 'aria-live': 'polite' }, statusText, statusPct),
    h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, meterFill),
    h('div', { class: 'stats' }, sBlocks.el, sFrames.el, sErrors.el, sRate.el),
    h(
      'ul',
      { class: 'tips' },
      h('li', null, 'Giữ máy cách màn hình gửi khoảng 20–40 cm, mã QR nằm gọn trong khung.'),
      h('li', null, 'Bắt đầu quét lúc nào cũng được; lỡ khung nào cũng không sao.'),
      h('li', null, 'Nếu khó bắt mã: tăng độ sáng màn hình gửi, tránh lóa, hoặc giảm kích thước khối.'),
    ),
  );

  const doneView = h('div', { class: 'hidden' });

  container.append(
    screenHeader('Nhận', () => onBack(), camSelect),
    notice,
    h(
      'div',
      { class: 'split' },
      h('section', { class: 'split-main' }, h('span', { class: 'label' }, 'Camera'), viewfinder),
      h('section', { class: 'split-side' }, scanView, doneView),
    ),
  );

  // ---------- helpers ----------
  function showError(msg: string | null): void {
    notice.textContent = msg ?? '';
    notice.classList.toggle('hidden', !msg);
  }

  function render(): void {
    const p = dec.getProgress();
    const pct = p.K ? Math.floor((p.decodedBlocks / p.K) * 100) : p.meta ? 100 : 0;
    viewfinder.classList.toggle('locked', p.transferId !== null);
    if (p.meta) statusText.textContent = `${p.meta.fileName} · ${formatBytes(p.meta.fileSize)}`;
    else if (p.transferId !== null) statusText.textContent = 'Đã bắt được tín hiệu, đang chờ thông tin tệp…';
    statusPct.textContent = p.transferId !== null ? `${pct}%` : '';
    meterFill.style.width = `${pct}%`;
    meterFill.parentElement!.setAttribute('aria-valuenow', String(pct));
    sBlocks.value.textContent = p.K ? `${formatNumber(p.decodedBlocks)}/${formatNumber(p.K)}` : '–';
    sFrames.value.textContent = formatNumber(p.dataFrames);
    sErrors.value.textContent = formatNumber(p.invalidFrames);
    sRate.value.textContent = formatNumber(scanRate);
  }

  function resetScan(): void {
    dec = new LTDecoder();
    finishing = false;
    startedAt = 0;
    statusText.textContent = 'Hướng camera vào mã QR trên máy gửi';
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
    doneView.classList.add('hidden');
    scanView.classList.remove('hidden');
    viewfinder.classList.remove('done');
    showError(null);
    render();
  }

  // ---------- camera ----------
  function stopCamera(): void {
    cancelAnimationFrame(raf);
    raf = 0;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
  }

  async function startCamera(deviceId?: string): Promise<void> {
    stopCamera();
    showError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      vfPlaceholder.textContent = 'Camera không khả dụng';
      showError('Trình duyệt chỉ cho dùng camera trên trang HTTPS hoặc localhost. Hãy mở ứng dụng qua địa chỉ https://.');
      return;
    }
    vfPlaceholder.textContent = 'Đang mở camera…';
    vfPlaceholder.classList.remove('hidden');
    try {
      const video_: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
      if (deviceId) video_.deviceId = { exact: deviceId };
      else video_.facingMode = { ideal: 'environment' };
      stream = await navigator.mediaDevices.getUserMedia({ video: video_, audio: false });
      video.srcObject = stream;
      await video.play();
      vfPlaceholder.classList.add('hidden');
      void listCameras();
      if (!worker) {
        worker = new QrWorker();
        worker.onmessage = onScan;
      }
      raf = requestAnimationFrame(loop);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      vfPlaceholder.textContent = 'Camera không khả dụng';
      showError(
        name === 'NotAllowedError'
          ? 'Quyền camera đã bị từ chối. Cho phép camera trong cài đặt trang rồi tải lại.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'Không tìm thấy camera phù hợp trên thiết bị này.'
            : name === 'NotReadableError'
              ? 'Camera đang được ứng dụng khác sử dụng.'
              : `Không mở được camera: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  async function listCameras(): Promise<void> {
    try {
      const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      camSelect.classList.toggle('hidden', cams.length < 2);
      if (cams.length < 2) return;
      const current = stream?.getVideoTracks()[0]?.getSettings().deviceId;
      camSelect.replaceChildren(
        ...cams.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === current }, d.label || `Camera ${i + 1}`)),
      );
    } catch {
      camSelect.classList.add('hidden');
    }
  }

  function loop(now: number): void {
    if (now - lastRateAt >= 1000) {
      scanRate = Math.round((scansThisSecond * 1000) / (now - lastRateAt));
      scansThisSecond = 0;
      lastRateAt = now;
      render();
    }
    const w = video.videoWidth;
    const hgt = video.videoHeight;
    if (!busy && worker && w && hgt && video.readyState >= 2) {
      const scale = Math.min(1, SCAN_EDGE / Math.max(w, hgt));
      const dw = Math.round(w * scale);
      const dh = Math.round(hgt * scale);
      if (scanCanvas.width !== dw || scanCanvas.height !== dh) {
        scanCanvas.width = dw;
        scanCanvas.height = dh;
      }
      scanCtx.drawImage(video, 0, 0, dw, dh);
      const img = scanCtx.getImageData(0, 0, dw, dh);
      busy = true;
      worker.postMessage({ data: img.data, width: dw, height: dh }, [img.data.buffer]);
    }
    raf = requestAnimationFrame(loop);
  }

  function onScan(e: MessageEvent): void {
    busy = false;
    scansThisSecond++;
    const { bytes } = e.data as { bytes: Uint8Array | null };
    if (!bytes || finishing) return;
    const result = dec.feed(bytes);
    if (result === 'invalid') {
      render();
      return;
    }
    if (result === 'new-transfer' || !startedAt) startedAt = performance.now();
    render();
    if (dec.complete) {
      finishing = true;
      void finish();
    }
  }

  // ---------- completion ----------
  async function finish(): Promise<void> {
    stopCamera();
    const elapsed = startedAt ? (performance.now() - startedAt) / 1000 : 0;
    const { payload, meta } = dec.getPayload();
    let restored: RestoredFile;
    try {
      restored = await restoreFile(payload, meta);
    } catch {
      showError('Đã nhận đủ dữ liệu nhưng giải nén thất bại. Hãy thử nhận lại.');
      return;
    }
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(new Blob([restored.data as BlobPart], { type: meta.mimeType }));
    renderDone(restored, elapsed);
  }

  function renderDone({ data, meta, verified }: RestoredFile, elapsed: number): void {
    const p = dec.getProgress();
    const rate = elapsed > 0 ? data.length / elapsed : 0;
    const rows: [string, string][] = [
      ['Kích thước', formatBytes(meta.fileSize)],
      ['Loại', meta.mimeType],
      ['Thời gian', elapsed ? formatDuration(elapsed) : '–'],
      ['Tốc độ', rate ? `${formatBytes(rate)}/s` : '–'],
      ['Khung đã dùng', `${formatNumber(p.dataFrames)} cho ${formatNumber(p.K)} khối`],
      ['SHA-256', `${toHex(meta.sha256).slice(0, 16)}…`],
    ];
    const download = h(
      'a',
      { class: 'btn block', href: blobUrl!, download: meta.fileName || 'tep-nhan-duoc' },
      icon(ICONS.download),
      'Tải xuống',
    );
    doneView.replaceChildren(
      h('span', { class: 'label received-label' }, 'Đã nhận'),
      h(
        'div',
        { class: 'panel' },
        h('div', { class: 'file-head' }, h('span', { class: 'file-name' }, meta.fileName || 'Tệp không tên')),
        h('dl', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
        h(
          'div',
          { class: `verdict ${verified ? 'ok' : 'bad'}` },
          icon(verified ? ICONS.check : ICONS.cross),
          verified ? 'Toàn vẹn — trùng khớp từng byte với tệp gốc' : 'Không khớp SHA-256 — tệp có thể bị hỏng, hãy nhận lại',
        ),
      ),
      h(
        'div',
        { class: 'actions' },
        download,
        h('button', { class: 'btn secondary block', type: 'button', onclick: () => { resetScan(); void startCamera(camSelect.value || undefined); } }, 'Nhận tệp khác'),
      ),
    );
    scanView.classList.add('hidden');
    doneView.classList.remove('hidden');
    vfPlaceholder.textContent = 'Đã nhận xong — camera đã tắt';
    vfPlaceholder.classList.remove('hidden');
    viewfinder.classList.add('done');
  }

  render();
  void startCamera();

  return () => {
    stopCamera();
    worker?.terminate();
    worker = null;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
  };
}
