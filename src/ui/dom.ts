type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/**
 * Tiny element factory. Strings become text nodes (never parsed as HTML), so
 * file names and other untrusted text are always safe to pass as children.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'style') el.setAttribute('style', String(value));
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2), value as EventListener);
    } else if (key in el) (el as unknown as Record<string, unknown>)[key] = value; // DOM property (incl. false)
    else if (value !== false) el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, ...children);
  return el;
}

export function append(el: Element, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
}

/** Static, trusted SVG markup only. */
export function icon(markup: string, cls = 'icon'): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = cls;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = markup;
  return span;
}

const svg = (body: string) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  arrowRight: svg('<path d="M3 8h10M9 4l4 4-4 4"/>'),
  arrowLeft: svg('<path d="M13 8H3M7 4L3 8l4 4"/>'),
  check: svg('<path d="M3 8.5l3 3 7-7"/>'),
  cross: svg('<path d="M4 4l8 8M12 4l-8 8"/>'),
  pause: svg('<path d="M5.5 3.5v9M10.5 3.5v9"/>'),
  play: svg('<path d="M5 3.5l7 4.5-7 4.5z"/>'),
  stop: svg('<rect x="4" y="4" width="8" height="8" rx="1"/>'),
  upload: svg('<path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10"/>'),
  download: svg('<path d="M8 3v8M4.5 7.5L8 11l3.5-3.5M3 13h10"/>'),
};

const nf1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

export function formatBytes(n: number): string {
  if (n < 1024) return `${nf0.format(n)} B`;
  if (n < 1024 * 1024) return `${nf1.format(n / 1024)} KB`;
  return `${nf1.format(n / (1024 * 1024))} MB`;
}

export function formatNumber(n: number): string {
  return nf0.format(n);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m} phút ${r} giây` : `${m} phút`;
  return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}

/** Segmented control (radio group). Returns the root and a getter. */
export function segmented<T extends string | number>(
  name: string,
  options: { value: T; label: string }[],
  initial: T,
  onChange?: (v: T) => void,
): { root: HTMLElement; get(): T } {
  let current = initial;
  const root = h('div', { class: 'segmented', role: 'radiogroup' });
  for (const opt of options) {
    const id = `${name}-${opt.value}`;
    const input = h('input', {
      type: 'radio',
      name,
      id,
      value: String(opt.value),
      checked: opt.value === initial,
      onchange: () => {
        current = opt.value;
        onChange?.(opt.value);
      },
    });
    root.append(input, h('label', { htmlFor: id }, opt.label));
  }
  return { root, get: () => current };
}

/** Header shared by the sub-screens. */
export function screenHeader(title: string, onBack: () => void, extra?: Node): HTMLElement {
  return h(
    'header',
    { class: 'screen-header' },
    h('button', { class: 'link-button', type: 'button', onclick: onBack }, icon(ICONS.arrowLeft), 'AirGap'),
    h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '/'),
    h('h1', { class: 'screen-title' }, title),
    extra ? h('div', { class: 'header-extra' }, extra) : null,
  );
}
