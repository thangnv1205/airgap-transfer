import { LTDecoder, restoreFile } from '../core/index.js';
import QrWorker from './qr-worker.ts?worker&inline';

import './style.css';

export function mountReceiver(container: HTMLElement, onBack: () => void): () => void {
  container.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'card';

  const title = document.createElement('h1');
  title.textContent = 'Nhận file';

  const back = document.createElement('button');
  back.textContent = '← Quay lại';
  back.className = 'secondary';
  back.style.marginBottom = '12px';

  const err = document.createElement('div');
  err.className = 'err hide';
  err.style.marginBottom = '10px';

  function showError(msg: string): void {
    err.textContent = msg;
    err.classList.remove('hide');
  }

  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.style.width = '100%';
  video.style.borderRadius = '10px';
  video.style.background = '#000';
  video.style.display = 'none';

  const camSelect = document.createElement('select');
  camSelect.className = 'secondary';
  camSelect.style.marginBottom = '8px';
  camSelect.classList.add('hide');

  const info = document.createElement('div');
  info.className = 'kv hide';
  info.innerHTML = '<div class="tiny">File</div><div id="info-name" class="flash">–</div>';

  const sizeInfo = document.createElement('div');
  sizeInfo.className = 'kv hide';
  sizeInfo.innerHTML = '<div class="tiny">Kích thước</div><div id="info-size" class="flash">–</div>';

  const progressWrap = document.createElement('div');
  progressWrap.className = 'kv hide';
  progressWrap.innerHTML = '<div class="tiny">Tiến độ (block / K)</div>';
  const progressBar = document.createElement('div');
  progressBar.style.width = '100%';
  progressBar.style.height = '10px';
  progressBar.style.background = '#e2e8f0';
  progressBar.style.borderRadius = '6px';
  progressBar.style.overflow = 'hidden';
  const progressFill = document.createElement('div');
  progressFill.style.width = '0%';
  progressFill.style.height = '100%';
  progressFill.style.background = '#0f172a';
  progressWrap.appendChild(progressBar);
  progressBar.appendChild(progressFill);
  const progressVal = document.createElement('div');
  progressVal.className = 'tiny';
  progressVal.style.textAlign = 'right';
  progressVal.textContent = '0 / 0';
  progressWrap.appendChild(progressVal);

  const statWrap = document.createElement('div');
  statWrap.style.display = 'grid';
  statWrap.style.gridTemplateColumns = '1fr 1fr';
  statWrap.style.gap = '8px';
  statWrap.style.marginTop = '8px';
  const stat = (label: string, id: string) => {
    const d = document.createElement('div');
    d.className = 'kv';
    d.innerHTML = `<div class="tiny">${label}</div><div id="${id}" class="flash">–</div>`;
    return d;
  };
  const statValid = stat('Frame hợp lệ', 'stat-valid');
  const statErr = stat('Frame lỗi', 'stat-err');
  const statSpeed = stat('Tốc độ quét', 'stat-speed');
  statWrap.append(statValid, statErr, statSpeed);

  const result = document.createElement('div');
  result.className = 'hide';
  result.style.display = 'flex';
  result.style.flexDirection = 'column';
  result.style.alignItems = 'center';
  result.style.gap = '8px';
  result.style.marginTop = '10px';
  const resultIcon = document.createElement('div');
  resultIcon.style.fontSize = '2rem';
  const btnDownload = document.createElement('button');
  btnDownload.textContent = 'Tải về';
  btnDownload.className = 'ok';
  btnDownload.classList.add('hide');
  const btnAnother = document.createElement('button');
  btnAnother.textContent = 'Nhận file khác';
  btnAnother.className = 'secondary';
  btnAnother.classList.add('hide');

  card.append(back, err, camSelect, video, info, sizeInfo, progressWrap, statWrap, result, resultIcon, btnDownload, btnAnother);
  container.append(card);

  const g = (id: string) => document.getElementById(id)!;

  let stream: MediaStream | null = null;
  let raf: number | null = null;
  let worker: Worker | null = null;
  let dec = new LTDecoder();
  let busy = false;
  let processed = 0;
  let lastSec = performance.now();
  let finishing = false;
  let restoredBlobUrl: string | null = null;
  let offCanvas: HTMLCanvasElement | null = null;
  let offCtx: CanvasRenderingContext2D | null = null;

  function cleanup(): void {
    stopCamera();
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    if (worker) { worker.terminate(); worker = null; }
    dec = new LTDecoder();
    busy = false;
    finishing = false;
    if (restoredBlobUrl) { URL.revokeObjectURL(restoredBlobUrl); restoredBlobUrl = null; }
    offCanvas = null;
    offCtx = null;
  }

  function stopCamera(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    video.srcObject = null;
    video.style.display = 'none';
  }

  function resetDisplay(): void {
    g('info-name').textContent = '–';
    g('info-size').textContent = '–';
    info.classList.add('hide');
    sizeInfo.classList.add('hide');
    progressWrap.classList.add('hide');
    progressFill.style.width = '0%';
    g('stat-valid').textContent = '–';
    g('stat-err').textContent = '–';
    g('stat-speed').textContent = '–';
    processed = 0;
    lastSec = performance.now();
    result.classList.add('hide');
    btnDownload.classList.add('hide');
    btnAnother.classList.add('hide');
    if (restoredBlobUrl) { URL.revokeObjectURL(restoredBlobUrl); restoredBlobUrl = null; }
  }

  function updateStats(): void {
    const p = dec.getProgress();
    g('stat-valid').textContent = String(p.dataFrames);
    g('stat-err').textContent = String(p.invalidFrames);
    if (p.K > 0) {
      progressWrap.classList.remove('hide');
      const pct = p.K > 0 ? Math.round((p.decodedBlocks / p.K) * 100) : 0;
      progressFill.style.width = pct + '%';
      progressVal.textContent = `${p.decodedBlocks} / ${p.K}`;
    }
    if (p.meta) {
      info.classList.remove('hide');
      sizeInfo.classList.remove('hide');
      g('info-name').textContent = p.meta.fileName;
      g('info-size').textContent = (p.meta.fileSize / 1024).toFixed(1) + ' KB';
    }
  }

  function tickSpeed(now: number): void {
    if (now - lastSec >= 1000) {
      g('stat-speed').textContent = processed + ' frame/s';
      processed = 0;
      lastSec = now;
    }
  }

  function renderFrame(width: number, height: number): void {
    if (!width || !height) return;
    const scale = Math.min(800 / width, 800 / height, 1);
    const dw = Math.floor(width * scale);
    const dh = Math.floor(height * scale);
    if (!offCanvas || offCanvas.width !== dw || offCanvas.height !== dh) {
      offCanvas = document.createElement('canvas');
      offCanvas.width = dw;
      offCanvas.height = dh;
      offCtx = offCanvas.getContext('2d', { willReadFrequently: true })!;
    } else {
      offCanvas.width = dw;
      offCanvas.height = dh;
    }
    const ctx = offCtx!;
    ctx.drawImage(video, 0, 0, dw, dh);
    const img = ctx.getImageData(0, 0, dw, dh);
    if (worker && !busy) {
      busy = true;
      worker.postMessage({ data: img.data, width: dw, height: dh }, [img.data.buffer]);
    }
  }

  function loop(now: number): void {
    tickSpeed(now);
    if (video.readyState >= 2) renderFrame(video.videoWidth, video.videoHeight);
    raf = requestAnimationFrame(loop);
  }

  async function startCamera(deviceId?: string): Promise<void> {
    stopCamera();
    err.classList.add('hide');
    if (!window.isSecureContext) {
      showError('Không phải bối cảnh bảo mật (secure context). Mở trang trên localhost hoặc HTTPS để dùng camera.');
      return;
    }
    try {
      const constraint: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
      if (deviceId) constraint.deviceId = { exact: deviceId };
      else constraint.facingMode = 'environment';
      stream = await navigator.mediaDevices.getUserMedia({ video: constraint });
      video.srcObject = stream;
      video.style.display = 'block';
      await video.play();
      await listCameras();
      if (!worker) {
        worker = new QrWorker();
        worker.onmessage = (e: MessageEvent) => {
          const { bytes } = e.data as { bytes: Uint8Array | null };
          busy = false;
          processed++;
          if (dec && bytes && !finishing) {
            const res = dec.feed(bytes);
            if (res === 'new-transfer') {
              dec = new LTDecoder();
              resetDisplay();
            }
            updateStats();
            if (dec.complete && !finishing) {
              finishing = true;
              void finish();
            }
          }
        };
      }
      if (!raf) raf = requestAnimationFrame(loop);
    } catch (e: any) {
      const name = e?.name ?? '';
      const msg = e?.message ?? String(e);
      if (name === 'NotAllowedError') showError('Bạn đã từ chối quyền truy cập camera.');
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') showError('Không tìm thấy camera trên thiết bị này.');
      else if (name === 'NotReadableError') showError('Camera đang được dùng bởi ứng dụng khác.');
      else showError('Không mở được camera: ' + msg);
    }
  }

  async function listCameras(): Promise<void> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices.filter((d) => d.kind === 'videoinput');
      camSelect.innerHTML = '';
      if (videos.length <= 1) {
        camSelect.classList.add('hide');
        return;
      }
      let currentId = '';
      const track = stream?.getVideoTracks()[0];
      if (track) currentId = track.getSettings().deviceId ?? '';
      for (const d of videos) {
        const o = document.createElement('option');
        o.value = d.deviceId;
        o.textContent = d.label || `Camera ${d.deviceId.slice(0, 6)}`;
        if (d.deviceId === currentId) o.selected = true;
        camSelect.append(o);
      }
      camSelect.classList.remove('hide');
      camSelect.onchange = () => { void startCamera(camSelect.value); };
    } catch { /* enumeration optional */ }
  }

  async function finish(): Promise<void> {
    try {
      stopCamera();
      if (raf) cancelAnimationFrame(raf);
      raf = null;
      if (!dec.complete) return;
      const { payload, meta } = dec.getPayload();
      const restored = await restoreFile(payload, meta);
      result.classList.remove('hide');
      resultIcon.textContent = restored.verified ? '✅ SHA-256 khớp' : '❌ SHA-256 KHÔNG khớp';
      btnDownload.classList.remove('hide');
      btnAnother.classList.remove('hide');
      const blob = new Blob([restored.data as BlobPart], { type: meta.mimeType });
      restoredBlobUrl = URL.createObjectURL(blob);
      btnDownload.onclick = () => {
        const a = document.createElement('a');
        a.href = restoredBlobUrl!;
        a.download = meta.fileName || 'file';
        a.click();
      };
    } catch {
      showError('Giải nén thất bại');
    }
  }

  btnAnother.onclick = () => {
    dec = new LTDecoder();
    finishing = false;
    resetDisplay();
    void startCamera();
  };

  back.onclick = () => { cleanup(); onBack(); };

  void startCamera();

  return cleanup;
}
