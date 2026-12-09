import { bytesToQr, LTEncoder, prepareFile, type EccLevel, type PreparedPayload } from '../core/index.js';
import { formatBytes, formatDuration, formatNumber, h, icon, ICONS, screenHeader, segmented } from './dom.js';

/** LT overhead used for time estimates (data frames needed ≈ K × this). */
const OVERHEAD = 1.15;
const META_EVERY = 10;

const MAXIMIZE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>';
const MINIMIZE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/></svg>';

/**
 * Two-column sender: source + options on the left, the live QR stream on the right.
 * Broadcasting starts as soon as a source is ready.
 */
export function mountSender(container: HTMLElement, onBack: () => void): () => void {
  // ---------- state ----------
  let prepared: PreparedPayload | null = null;
  let preparing = false;
  let encoder: LTEncoder | null = null;
  let raf = 0;
  let playing = false;
  let maximized = false;
  let lastFrameAt = 0;
  let lastQrSize = 0;
  let wakeLock: WakeLockSentinel | null = null;

  // ---------- left: source ----------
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
      h('button', { class: 'btn block', type: 'button', onclick: () => void loadText() }, 'Phát văn bản này'),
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

  const sumName = h('span', { class: 'file-name' });
  const sumSize = h('span', { class: 'num muted' });
  const sumDl = h('dl', { class: 'kv' });
  const summary = h(
    'section',
    { class: 'section hidden' },
    h('span', { class: 'label' }, 'Đang phát'),
    h('div', { class: 'panel' }, h('div', { class: 'file-head' }, sumName, sumSize), sumDl),
    h('div', { class: 'actions' }, h('button', { class: 'btn secondary block', type: 'button', onclick: () => resetSource() }, 'Chọn nguồn khác')),
  );

  // Block size changes the encoding, so it restarts the stream; FPS and ECC apply live.
  const fps = segmented('fps', [6, 10, 15, 20].map((v) => ({ value: v, label: String(v) })), 10, () => renderSummary());
  const block = segmented('bs', [200, 400, 800].map((v) => ({ value: v, label: String(v) })), 400, () => {
    renderSummary();
    if (prepared) startBroadcast();
  });
  const ecc = segmented<EccLevel>('ecc', [{ value: 'L', label: 'L' }, { value: 'M', label: 'M' }], 'L');

  const optionRow = (title: string, hint: string, control: HTMLElement) =>
    h('div', { class: 'option-row' }, h('div', null, title, h('span', { class: 'hint' }, hint)), control);

  const options = h(
    'section',
    { class: 'section' },
    h('span', { class: 'label' }, 'Tuỳ chọn truyền'),
    h(
      'div',
      { class: 'options-body' },
      optionRow('Khung hình / giây', 'Cao hơn thì nhanh hơn, nếu camera theo kịp', fps.root),
      optionRow('Kích thước khối (byte)', 'Lớn hơn thì ít khung hơn nhưng mã QR dày hơn. Đổi sẽ phát lại từ đầu', block.root),
      optionRow('Mức sửa lỗi QR', 'M chịu lóa và mờ tốt hơn, mã dày hơn', ecc.root),
    ),
  );

  // ---------- right: QR ----------
  const canvas = h('canvas', { class: 'hidden', 'aria-label': 'Mã QR đang phát' });
  const empty = h(
    'div',
    { class: 'qr-empty' },
    h('div', { class: 'qr-empty-mark', 'aria-hidden': 'true' }),
    h('div', null, 'Mã QR sẽ hiện ở đây'),
    h('div', { class: 'muted' }, 'Chọn tệp hoặc văn bản ở bên trái'),
  );
  const stage = h('div', { class: 'qr-stage' }, empty, canvas);
  const qrStatus = h('div', { class: 'num qr-status' });
  const pauseBtn = h('button', { class: 'btn secondary', type: 'button', disabled: true, onclick: () => setPlaying(!playing) });
  const maxBtn = h('button', { class: 'btn secondary', type: 'button', disabled: true, onclick: () => setMaximized(!maximized) });
  const qrPanel = h(
    'section',
    { class: 'qr-panel' },
    h('span', { class: 'label qr-label' }, 'Mã QR'),
    stage,
    h('div', { class: 'qr-bar' }, qrStatus, h('div', { class: 'qr-controls' }, pauseBtn, maxBtn)),
  );

  container.append(
    screenHeader('Gửi', () => onBack()),
    notice,
    h(
      'div',
      { class: 'split' },
      h('div', { class: 'split-main' }, sourceSection, summary, options),
      h('div', { class: 'split-side' }, qrPanel),
    ),
  );

  // ---------- logic ----------
  function showError(msg: string | null): void {
    notice.textContent = msg ?? '';
    notice.classList.toggle('hidden', !msg);
  }

  async function load(data: Uint8Array, name: string, mime: string): Promise<void> {
    if (preparing) return;
    preparing = true;
    showError(null);
    try {
      prepared = await prepareFile(data, name, mime);
      sourceSection.classList.add('hidden');
      summary.classList.remove('hidden');
      renderSummary();
      startBroadcast();
      // On narrow screens the QR sits below the form: bring it into view.
      // Whatever the layout, make sure the QR is on screen once streaming starts.
      const r = qrPanel.getBoundingClientRect();
      if (r.top < 0 || r.top > window.innerHeight * 0.6) {
        const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        qrPanel.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      }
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
    stopBroadcast();
    prepared = null;
    fileInput.value = '';
    summary.classList.add('hidden');
    sourceSection.classList.remove('hidden');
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
      encoder = null;
      showError(`Không tạo được luồng phát: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    empty.classList.add('hidden');
    canvas.classList.remove('hidden');
    pauseBtn.disabled = false;
    maxBtn.disabled = false;
    void requestWakeLock();
    setPlaying(true);
    drawFrame(); // first code immediately
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function stopBroadcast(): void {
    cancelAnimationFrame(raf);
    raf = 0;
    encoder = null;
    playing = false;
    lastQrSize = 0;
    setMaximized(false);
    releaseWakeLock();
    canvas.classList.add('hidden');
    empty.classList.remove('hidden');
    pauseBtn.disabled = true;
    maxBtn.disabled = true;
    qrPanel.classList.remove('live', 'paused');
    pauseBtn.replaceChildren(icon(ICONS.pause), 'Tạm dừng');
    qrStatus.replaceChildren('Chưa phát');
  }

  function setPlaying(on: boolean): void {
    playing = on;
    qrPanel.classList.toggle('live', on);
    qrPanel.classList.toggle('paused', !on);
    pauseBtn.replaceChildren(icon(on ? ICONS.pause : ICONS.play), on ? 'Tạm dừng' : 'Tiếp tục');
    if (on) lastFrameAt = performance.now();
    renderStatus();
  }

  function setMaximized(on: boolean): void {
    maximized = on;
    qrPanel.classList.toggle('maximized', on);
    document.body.classList.toggle('no-scroll', on);
    maxBtn.replaceChildren(icon(on ? MINIMIZE_ICON : MAXIMIZE_ICON), on ? 'Thu nhỏ' : 'Phóng to');
    canvas.width = 0; // force a resize on the next frame
    if (encoder) drawFrame();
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
    const avail = Math.max(64, Math.min(stage.clientWidth, stage.clientHeight));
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
    lastQrSize = qr.size;
    renderStatus();
  }

  function renderStatus(): void {
    if (!encoder) return;
    const sent = encoder.framesSent;
    const rounds = encoder.K === 0 ? 0 : sent / (encoder.K * OVERHEAD);
    const parts = [
      playing ? 'Đang phát' : 'Tạm dừng',
      `khung ${formatNumber(sent)}`,
      `${rounds.toFixed(1).replace('.', ',')} lượt`,
    ];
    if (lastQrSize) parts.push(`QR ${lastQrSize}×${lastQrSize}`);
    qrStatus.replaceChildren(h('span', { class: 'live-dot' }), parts.join(' · '));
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
    if (!encoder || (e.target instanceof HTMLElement && e.target.matches('textarea, input'))) return;
    if (e.key === ' ') {
      e.preventDefault();
      setPlaying(!playing);
    } else if (e.key === 'Escape' && maximized) setMaximized(false);
    else if (e.key === 'f' || e.key === 'F') setMaximized(!maximized);
  }

  function onVisibility(): void {
    if (document.visibilityState === 'visible' && encoder) void requestWakeLock();
  }

  // Rotation / resize: re-fit the QR immediately, even while paused.
  const resizeObserver = new ResizeObserver(() => {
    if (!encoder || !lastQrSize) return;
    canvas.width = 0;
    drawFrame();
  });
  resizeObserver.observe(stage);

  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  stopBroadcast(); // initial idle state of the QR panel

  return () => {
    stopBroadcast();
    resizeObserver.disconnect();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
