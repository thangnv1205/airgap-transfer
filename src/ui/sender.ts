import { bytesToQr, LTEncoder, prepareFile, type EccLevel, type PreparedPayload } from '../core/index.js';
import { formatBytes, formatDuration, formatNumber, h, icon, ICONS, screenHeader, segmented } from './dom.js';

/** LT overhead used for time estimates (data frames needed ≈ K × this). */
const OVERHEAD = 1.15;
const META_EVERY = 10;

export function mountSender(container: HTMLElement, onBack: () => void): () => void {
  // ---------- state ----------
  let prepared: PreparedPayload | null = null;
  let preparing = false;
  let encoder: LTEncoder | null = null;
  let raf = 0;
  let playing = false;
  let lastFrameAt = 0;
  let lastQrSize = 0;
  let wakeLock: WakeLockSentinel | null = null;

  // ---------- setup screen ----------
  const notice = h('div', { class: 'notice hidden', role: 'alert' });

  const fileInput = h('input', {
    type: 'file',
    class: 'hidden',
    onchange: () => {
      const f = fileInput.files?.[0];
      if (f) void loadFile(f);
    },
  });

  const dropzone = h(
    'div',
    { class: 'dropzone' },
    icon(ICONS.upload),
    h('div', null, 'Thả tệp vào đây'),
    h('button', { class: 'btn secondary', type: 'button', onclick: () => fileInput.click() }, 'Chọn tệp từ thiết bị'),
    fileInput,
  );
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragging');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragging');
    const f = e.dataTransfer?.files[0];
    if (f) void loadFile(f);
  });

  const textArea = h('textarea', { placeholder: 'Dán hoặc gõ văn bản cần gửi…', spellcheck: false });
  const textPane = h(
    'div',
    { class: 'hidden' },
    textArea,
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn secondary block', type: 'button', onclick: () => void loadText() }, 'Dùng văn bản này'),
    ),
  );

  const sourceTabs = segmented(
    'src',
    [
      { value: 'file', label: 'Tệp' },
      { value: 'text', label: 'Văn bản' },
    ],
    'file',
    (v) => {
      dropzone.classList.toggle('hidden', v !== 'file');
      textPane.classList.toggle('hidden', v !== 'text');
    },
  );

  const sourceSection = h(
    'section',
    { class: 'section' },
    h('span', { class: 'label' }, 'Nguồn'),
    h('div', { class: 'tabs' }, sourceTabs.root),
    dropzone,
    textPane,
  );

  // summary of the chosen file
  const sumName = h('span', { class: 'file-name' });
  const sumSize = h('span', { class: 'num muted' });
  const sumDl = h('dl', { class: 'kv' });
  const summary = h(
    'section',
    { class: 'section hidden' },
    h('span', { class: 'label' }, 'Sẵn sàng phát'),
    h('div', { class: 'panel' }, h('div', { class: 'file-head' }, sumName, sumSize), sumDl),
  );

  const fps = segmented('fps', [6, 10, 15, 20].map((v) => ({ value: v, label: String(v) })), 10, () => renderSummary());
  const block = segmented('bs', [200, 400, 800].map((v) => ({ value: v, label: String(v) })), 400, () => renderSummary());
  const ecc = segmented<EccLevel>('ecc', [{ value: 'L', label: 'L' }, { value: 'M', label: 'M' }], 'L');

  const optionRow = (title: string, hint: string, control: HTMLElement) =>
    h('div', { class: 'option-row' }, h('div', null, title, h('span', { class: 'hint' }, hint)), control);

  const options = h(
    'details',
    { class: 'options section' },
    h('summary', null, h('span', { class: 'label' }, 'Tuỳ chọn truyền')),
    h(
      'div',
      { class: 'options-body' },
      optionRow('Khung hình / giây', 'Cao hơn thì nhanh hơn, nếu camera theo kịp', fps.root),
      optionRow('Kích thước khối (byte)', 'Lớn hơn thì ít khung hơn nhưng mã QR dày hơn', block.root),
      optionRow('Mức sửa lỗi QR', 'M chịu lóa và mờ tốt hơn, mã dày hơn', ecc.root),
    ),
  );

  const startBtn = h(
    'button',
    { class: 'btn block', type: 'button', disabled: true, onclick: () => startBroadcast() },
    'Bắt đầu phát',
    icon(ICONS.arrowRight),
  );
  const clearBtn = h('button', { class: 'btn secondary block hidden', type: 'button', onclick: () => resetSource() }, 'Chọn nguồn khác');

  const setup = h(
    'div',
    null,
    screenHeader('Gửi', () => onBack()),
    notice,
    sourceSection,
    summary,
    options,
    h('div', { class: 'actions' }, startBtn, clearBtn),
  );

  // ---------- broadcast screen ----------
  const canvas = h('canvas', { 'aria-label': 'Mã QR đang phát' });
  const stage = h('div', { class: 'broadcast-stage' }, canvas);
  const bName = h('div', { class: 'file-name' });
  const bStats = h('div', { class: 'num' });
  const pauseBtn = h('button', { class: 'btn secondary', type: 'button', onclick: () => setPlaying(!playing) });
  const stopBtn = h('button', { class: 'btn', type: 'button', onclick: () => stopBroadcast() }, icon(ICONS.stop), 'Dừng');
  const broadcast = h(
    'div',
    { class: 'broadcast hidden' },
    stage,
    h(
      'div',
      { class: 'broadcast-bar' },
      h('div', { class: 'broadcast-meta' }, bName, bStats),
      h('div', { class: 'broadcast-controls' }, pauseBtn, stopBtn),
    ),
  );

  container.append(setup, broadcast);

  // ---------- logic ----------
  function showError(msg: string | null): void {
    notice.textContent = msg ?? '';
    notice.classList.toggle('hidden', !msg);
  }

  async function load(data: Uint8Array, name: string, mime: string): Promise<void> {
    if (preparing) return;
    preparing = true;
    showError(null);
    startBtn.disabled = true;
    try {
      prepared = await prepareFile(data, name, mime);
      sourceSection.classList.add('hidden');
      summary.classList.remove('hidden');
      clearBtn.classList.remove('hidden');
      startBtn.disabled = false;
      renderSummary();
    } catch (e) {
      prepared = null;
      showError(`Không đọc được tệp: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      preparing = false;
    }
  }

  async function loadFile(f: File): Promise<void> {
    await load(new Uint8Array(await f.arrayBuffer()), f.name, f.type);
  }

  async function loadText(): Promise<void> {
    const text = textArea.value;
    if (!text.trim()) {
      showError('Chưa có nội dung văn bản.');
      return;
    }
    await load(new TextEncoder().encode(text), 'van-ban.txt', 'text/plain;charset=utf-8');
  }

  function resetSource(): void {
    prepared = null;
    fileInput.value = '';
    summary.classList.add('hidden');
    clearBtn.classList.add('hidden');
    sourceSection.classList.remove('hidden');
    startBtn.disabled = true;
    showError(null);
  }

  function renderSummary(): void {
    if (!prepared) return;
    const { meta } = prepared;
    const K = Math.ceil(meta.payloadSize / block.get());
    const framesNeeded = Math.ceil(K * OVERHEAD * (META_EVERY / (META_EVERY - 1)));
    sumName.textContent = meta.fileName;
    sumSize.textContent = formatBytes(meta.fileSize);
    const ratio = meta.fileSize ? Math.round((meta.payloadSize / meta.fileSize) * 100) : 100;
    const rows: [string, string][] = [
      ['Sau nén', meta.compressed ? `${formatBytes(meta.payloadSize)} (${ratio}%)` : 'Không nén được'],
      ['Số khối', formatNumber(K)],
      ['Khung tối thiểu', `≈ ${formatNumber(framesNeeded)}`],
      ['Thời gian ước tính', K === 0 ? 'Tức thì' : `≈ ${formatDuration(framesNeeded / fps.get())}`],
    ];
    sumDl.replaceChildren(...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  }

  function startBroadcast(): void {
    if (!prepared) return;
    try {
      encoder = new LTEncoder(prepared.payload, prepared.meta, { blockSize: block.get(), metaEvery: META_EVERY });
    } catch (e) {
      showError(`Không tạo được luồng phát: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    bName.textContent = `${prepared.meta.fileName} · ${formatBytes(prepared.meta.fileSize)}`;
    setup.classList.add('hidden');
    broadcast.classList.remove('hidden');
    void requestWakeLock();
    setPlaying(true);
    drawFrame(); // first code immediately, layout is now visible
    raf = requestAnimationFrame(tick);
  }

  function stopBroadcast(): void {
    cancelAnimationFrame(raf);
    raf = 0;
    playing = false;
    encoder = null;
    releaseWakeLock();
    broadcast.classList.add('hidden');
    setup.classList.remove('hidden');
  }

  function setPlaying(on: boolean): void {
    playing = on;
    broadcast.classList.toggle('paused', !on);
    pauseBtn.replaceChildren(icon(on ? ICONS.pause : ICONS.play), on ? 'Tạm dừng' : 'Tiếp tục');
    if (on) lastFrameAt = performance.now();
    renderBroadcastStats();
  }

  function tick(now: number): void {
    const interval = 1000 / fps.get();
    if (playing && now - lastFrameAt >= interval) {
      // Keep cadence without drift; after throttling, resume instead of bursting.
      lastFrameAt = now - Math.min(interval, now - lastFrameAt - interval);
      drawFrame();
    }
    raf = requestAnimationFrame(tick);
  }

  function drawFrame(): void {
    if (!encoder) return;
    const qr = bytesToQr(encoder.nextFrame(), ecc.get());
    const quiet = 4;
    const modules = qr.size + quiet * 2;
    const avail = Math.max(64, Math.min(stage.clientWidth, stage.clientHeight) - 24);
    const dpr = window.devicePixelRatio || 1;
    // A whole number of device pixels per module keeps edges crisp for the camera.
    const scale = Math.max(1, Math.floor((avail * dpr) / modules));
    const px = scale * modules;
    if (canvas.width !== px) {
      canvas.width = px;
      canvas.height = px;
      canvas.style.width = `${px / dpr}px`;
      canvas.style.height = `${px / dpr}px`;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = '#000';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r * qr.size + c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      }
    }
    renderBroadcastStats(qr.size);
  }

  function renderBroadcastStats(qrSize = lastQrSize): void {
    lastQrSize = qrSize;
    if (!encoder) return;
    const sent = encoder.framesSent;
    const rounds = encoder.K === 0 ? 0 : sent / (encoder.K * OVERHEAD);
    const parts = [
      playing ? 'Đang phát' : 'Tạm dừng',
      `khung ${formatNumber(sent)}`,
      `${rounds.toFixed(1).replace('.', ',')} lượt`,
    ];
    if (qrSize) parts.push(`QR ${qrSize}×${qrSize}`);
    bStats.replaceChildren(h('span', { class: 'live-dot' }), parts.join(' · '));
  }

  async function requestWakeLock(): Promise<void> {
    try {
      wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      wakeLock = null;
    }
  }

  function releaseWakeLock(): void {
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
  }

  function onKey(e: KeyboardEvent): void {
    if (!encoder) return;
    if (e.key === ' ') {
      e.preventDefault();
      setPlaying(!playing);
    } else if (e.key === 'Escape') stopBroadcast();
  }

  function onVisibility(): void {
    if (document.visibilityState === 'visible' && encoder) void requestWakeLock();
  }

  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    stopBroadcast();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
