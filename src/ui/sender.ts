import {
  prepareFile,
  bytesToQr,
  LTEncoder,
} from '../core/index.js';

import './style.css';

export function mountSender(container: HTMLElement, onBack: () => void): () => void {
  container.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'card';

  const title = document.createElement('h1');
  title.textContent = 'Gửi file';
  card.append(title);

  const back = document.createElement('button');
  back.textContent = '← Quay lại';
  back.className = 'secondary';
  back.style.marginBottom = '12px';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '*/*';

  const drop = document.createElement('div');
  drop.textContent = 'Kéo thả file vào đây, hoặc bấm nút bên dưới';
  drop.style.border = '2px dashed var(--border)';
  drop.style.borderRadius = '10px';
  drop.style.padding = '18px';
  drop.style.textAlign = 'center';
  drop.style.color = 'var(--muted)';
  drop.style.background = '#fff';

  const btnChoose = document.createElement('button');
  btnChoose.textContent = 'Chọn file';
  btnChoose.className = 'secondary';
  btnChoose.style.width = '100%';

  const textLabel = document.createElement('label');
  textLabel.textContent = 'Hoặc dán văn bản (gửi như file text.txt):';
  const textArea = document.createElement('textarea');
  textArea.rows = 3;
  textArea.placeholder = 'Nhập nội dung văn bản...';
  textArea.style.width = '100%';
  textArea.style.border = '1px solid var(--border)';
  textArea.style.borderRadius = '8px';
  textArea.style.padding = '8px';
  const btnSendText = document.createElement('button');
  btnSendText.textContent = 'Gửi văn bản';
  btnSendText.className = 'secondary';
  btnSendText.style.width = '100%';

  const fileInfo = document.createElement('div');
  fileInfo.className = 'tiny';
  fileInfo.style.marginBottom = '8px';
  fileInfo.textContent = 'Chưa chọn file';

  const cfg = document.createElement('div');
  cfg.style.display = 'grid';
  cfg.style.gridTemplateColumns = '1fr 1fr';
  cfg.style.gap = '10px';
  cfg.style.marginBottom = '10px';

  const fpsRow = document.createElement('div');
  const fpsLabel = document.createElement('label');
  fpsLabel.textContent = 'FPS (1–30)';
  const fpsInput = document.createElement('input');
  fpsInput.type = 'range';
  fpsInput.min = '1';
  fpsInput.max = '30';
  fpsInput.value = '10';
  const fpsVal = document.createElement('span');
  fpsVal.textContent = '10';
  fpsInput.oninput = () => { fpsVal.textContent = fpsInput.value; };
  fpsRow.append(fpsLabel, fpsVal);
  fpsRow.style.display = 'flex';
  fpsRow.style.justifyContent = 'space-between';
  fpsRow.appendChild(fpsInput);

  const bsRow = document.createElement('div');
  const bsLabel = document.createElement('label');
  bsLabel.textContent = 'blockSize (50–1500)';
  const bsInput = document.createElement('input');
  bsInput.type = 'number';
  bsInput.value = '400';
  bsInput.min = '50';
  bsInput.max = '1500';
  bsRow.append(bsLabel, bsInput);
  bsRow.style.display = 'flex';
  bsRow.style.justifyContent = 'space-between';

  const eccRow = document.createElement('div');
  const eccLabel = document.createElement('label');
  eccLabel.textContent = 'Mức ECC QR';
  const eccSelect = document.createElement('select');
  for (const e of ['L', 'M']) {
    const o = document.createElement('option');
    o.value = e;
    o.textContent = e;
    eccSelect.append(o);
  }
  eccRow.append(eccLabel, eccSelect);
  eccRow.style.display = 'flex';
  eccRow.style.justifyContent = 'space-between';

  cfg.append(fpsRow, bsRow, eccRow);

  const hint = document.createElement('div');
  hint.className = 'tiny';
  hint.textContent = 'blockSize lớn hơn → ít frame hơn, mỗi QR lớn hơn. FPS cao hơn → truyền nhanh hơn.';

  const err = document.createElement('div');
  err.className = 'err hide';
  err.style.marginTop = '10px';

  // --- Chế độ phát (full-screen overlay) ---
  const overlay = document.createElement('div');
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.background = '#ffffff';
  overlay.style.display = 'none';
  overlay.style.flexDirection = 'column';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.zIndex = '50';
  overlay.style.padding = '12px';

  const canvasWrap = document.createElement('div');
  canvasWrap.style.display = 'flex';
  canvasWrap.style.flexDirection = 'column';
  canvasWrap.style.alignItems = 'center';
  canvasWrap.style.gap = '8px';
  const canvas = document.createElement('canvas');
  canvasWrap.append(canvas);

  const infoRow = document.createElement('div');
  infoRow.style.display = 'flex';
  infoRow.style.flexDirection = 'column';
  infoRow.style.alignItems = 'center';
  infoRow.style.gap = '4px';
  infoRow.style.marginTop = '8px';
  const fileLine = document.createElement('div');
  fileLine.className = 'tiny';
  fileLine.style.color = 'var(--muted)';
  const statLine = document.createElement('div');
  statLine.className = 'tiny';
  statLine.style.color = 'var(--muted)';
  infoRow.append(fileLine, statLine);

  const ctrlWrap = document.createElement('div');
  ctrlWrap.style.display = 'flex';
  ctrlWrap.style.gap = '8px';
  ctrlWrap.style.marginTop = '10px';
  const btnPause = document.createElement('button');
  btnPause.textContent = 'Dừng';
  const btnResume = document.createElement('button');
  btnResume.textContent = 'Tiếp tục';
  btnResume.className = 'secondary';
  btnResume.disabled = true;
  const btnChange = document.createElement('button');
  btnChange.textContent = 'Đổi file';
  btnChange.className = 'secondary';
  ctrlWrap.append(btnPause, btnResume, btnChange);
  overlay.append(canvasWrap, infoRow, ctrlWrap);

  // --- Thống kê (chế độ chuẩn bị) ---
  const stats = document.createElement('div');
  stats.style.display = 'grid';
  stats.style.gridTemplateColumns = '1fr 1fr';
  stats.style.gap = '8px';
  stats.style.marginTop = '10px';
  const stat = (label: string) => {
    const d = document.createElement('div');
    d.className = 'kv';
    d.innerHTML = `<div class="tiny">${label}</div><div id="stat-${label}" class="flash">–</div>`;
    return d;
  };
  const statFile = stat('File');
  const statKind = stat('Loại');
  const statK = stat('K');
  const statSize = stat('Phiên bản QR');
  const statSent = stat('Đã phát');
  const statEst = stat('Ước tính tối thiểu');
  stats.append(statFile, statKind, statK, statSize, statSent, statEst);

  card.append(back, fileInput, drop, btnChoose, textLabel, textArea, btnSendText, fileInfo, cfg, hint, stats, err, overlay);
  container.append(card);

  let encoder: LTEncoder | null = null;
  let raf: number | null = null;
  let playing = false;
  let last = 0;
  let interval = 100;
  let wakeLock: WakeLockSentinel | null = null;
  let preparing = false;
  let canvasW = 0;
  let canvasH = 0;

  function setFileInfo(name: string, size: number, compressed: boolean) {
    fileInfo.textContent = `${name} — ${(size / 1024).toFixed(1)} KB${compressed ? ' (đã nén)' : ''}`;
    (statFile.querySelector('#stat-File') as HTMLElement).textContent = name;
    (statKind.querySelector('#stat-Loại') as HTMLElement).textContent = compressed ? 'Đã nén' : 'Không nén';
  }

  function showOverlay(show: boolean): void {
    overlay.style.display = show ? 'flex' : 'none';
    card.style.display = show ? 'none' : '';
  }

  async function startTransfer(data: Uint8Array, fileName: string, mimeType: string) {
    if (preparing) return;
    preparing = true;
    btnChoose.disabled = true;
    btnSendText.disabled = true;
    err.classList.add('hide');
    try {
      const prep = await prepareFile(data, fileName, mimeType);
      const blockSize = Math.min(1500, Math.max(50, parseInt(bsInput.value, 10) || 400));
      bsInput.value = String(blockSize);
      encoder = new LTEncoder(prep.payload, prep.meta, {
        blockSize,
        metaEvery: 10,
      });
      const meta = prep.meta;
      setFileInfo(meta.fileName, meta.fileSize, meta.compressed);
      (statK.querySelector('#stat-K') as HTMLElement).textContent = String(encoder.K);
      (statSent.querySelector('#stat-Đã phát') as HTMLElement).textContent = '0';
      const est = (encoder.K * 1.15 / parseFloat(fpsInput.value)).toFixed(1);
      (statEst.querySelector('#stat-Ước tính tối thiểu') as HTMLElement).textContent = est + ' giây';
      playing = true;
      btnPause.disabled = false;
      btnResume.disabled = true;
      last = performance.now();
      requestWakeLock();
      showOverlay(true);
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    } catch (e: any) {
      err.textContent = 'Không chuẩn bị được truyền: ' + (e?.message ?? String(e));
      err.classList.remove('hide');
    } finally {
      preparing = false;
      btnChoose.disabled = false;
      btnSendText.disabled = false;
    }
  }

  function requestWakeLock(): void {
    void (navigator.wakeLock?.request('screen').then((wl) => { wakeLock = wl; }).catch(() => undefined));
  }
  function releaseWakeLock(): void {
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
  }

  function drawFrame(frameBytes: Uint8Array): void {
    const qr = bytesToQr(frameBytes, eccSelect.value as 'L' | 'M');
    const qrSize = qr.size;
    const quiet = 4;
    const total = qrSize + quiet * 2;
    const viewport = Math.min(innerWidth, innerHeight);
    const canvasPx = Math.floor(viewport * 0.92);
    const module = Math.floor(canvasPx / total);
    const px = module * total;
    if (px < 1) return;
    if (canvasW !== px || canvasH !== px) {
      canvasW = px;
      canvasH = px;
      canvas.width = px;
      canvas.height = px;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = '#000000';
    const mods = qr.modules;
    for (let r = 0; r < qrSize; r++) {
      const base = r * qrSize;
      for (let c = 0; c < qrSize; c++) {
        if (mods[base + c]!) {
          ctx.fillRect((c + quiet) * module, (r + quiet) * module, module, module);
        }
      }
    }
    const sent = encoder!.framesSent;
    (statSent.querySelector('#stat-Đã phát') as HTMLElement).textContent = String(sent);
    (statSize.querySelector('#stat-Phiên bản QR') as HTMLElement).textContent = String(qrSize);
    const est = (encoder!.K * 1.15 / parseFloat(fpsInput.value)).toFixed(1);
    (statEst.querySelector('#stat-Ước tính tối thiểu') as HTMLElement).textContent = est + ' giây';
    fileLine.textContent = `${prepFileName} — ${prepFileSizeKB} KB${prepCompressed ? ' (nén)' : ''}`;
    statLine.textContent = `K=${encoder!.K}  QR=${qrSize}×${qrSize}  Đã phát=${sent}  Ước tính=${est}s`;
  }

  let prepFileName = '';
  let prepFileSizeKB = '0';
  let prepCompressed = false;

  function tick(now: number): void {
    if (playing && encoder && now - last >= interval) {
      last = now;
      drawFrame(encoder.nextFrame());
      interval = 1000 / parseFloat(fpsInput.value);
    }
    raf = requestAnimationFrame(tick);
  }

  function cleanup(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    encoder = null;
    playing = false;
    releaseWakeLock();
    showOverlay(false);
  }

  fileInput.onchange = async () => {
    const f = fileInput.files?.[0] ?? null;
    if (!f) return;
    fileInfo.textContent = `${f.name} — ${(f.size / 1024).toFixed(1)} KB`;
    await startTransfer(await f.arrayBuffer().then((ab) => new Uint8Array(ab)), f.name, f.type || 'application/octet-stream');
  };

  btnChoose.onclick = () => fileInput.click();

  btnSendText.onclick = async () => {
    const t = textArea.value.trim();
    if (!t) return;
    const data = new TextEncoder().encode(t);
    await startTransfer(data, 'text.txt', 'text/plain');
  };

  const prevent = (e: Event) => { e.preventDefault(); };
  ['dragenter', 'dragover'].forEach((t) => { drop.addEventListener(t, prevent as EventListener); });
  drop.addEventListener('drop', async (e: DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0] ?? null;
    if (!f) return;
    fileInfo.textContent = `${f.name} — ${(f.size / 1024).toFixed(1)} KB`;
    await startTransfer(await f.arrayBuffer().then((ab) => new Uint8Array(ab)), f.name, f.type || 'application/octet-stream');
  });

  btnPause.onclick = () => {
    playing = false;
    btnPause.disabled = true;
    btnResume.disabled = false;
  };
  btnResume.onclick = () => {
    playing = true;
    btnPause.disabled = false;
    btnResume.disabled = true;
    last = performance.now();
  };
  btnChange.onclick = () => {
    playing = false;
    encoder = null;
    showOverlay(false);
    (statSent.querySelector('#stat-Đã phát') as HTMLElement).textContent = '–';
    (statSize.querySelector('#stat-Phiên bản QR') as HTMLElement).textContent = '–';
    (statEst.querySelector('#stat-Ước tính tối thiểu') as HTMLElement).textContent = '–';
    fileLine.textContent = '';
    statLine.textContent = '';
    fileInfo.textContent = 'Chưa chọn file';
  };
  back.onclick = () => { cleanup(); onBack(); };

  return cleanup;
}
