import { h, icon, ICONS } from './dom.js';
import { mountReceiver } from './receiver.js';
import { mountSender } from './sender.js';
import './style.css';

export function start(): void {
  const app = document.getElementById('app')!;
  let cleanup: (() => void) | null = null;

  function show(build: () => (() => void) | void, wide = false): void {
    cleanup?.();
    cleanup = null;
    app.replaceChildren();
    app.classList.toggle('wide', wide);
    window.scrollTo(0, 0);
    cleanup = build() ?? null;
  }

  function home(): void {
    show(() => {
      const choice = (title: string, desc: string, onclick: () => void) =>
        h(
          'button',
          { class: 'choice', type: 'button', onclick },
          h('span', { class: 'choice-title' }, title),
          h('span', { class: 'choice-desc' }, desc),
          icon(ICONS.arrowRight),
        );

      app.append(
        h('div', { class: 'wordmark' }, 'AIRGAP', h('b', null, '·')),
        h(
          'section',
          { class: 'home-hero' },
          h('h1', null, 'Truyền file bằng ánh sáng.'),
          h(
            'p',
            null,
            'Không Wi-Fi, Bluetooth, cáp hay Internet. Một thiết bị phát file thành chuỗi mã QR, thiết bị kia quét bằng camera.',
          ),
        ),
        h(
          'nav',
          { class: 'choices', 'aria-label': 'Chọn vai trò' },
          choice('Gửi', 'Phát một tệp hoặc đoạn văn bản thành mã QR', () => show((): (() => void) => mountSender(app, home), true)),
          choice('Nhận', 'Quét mã QR bằng camera của thiết bị này', () => show((): (() => void) => mountReceiver(app, home), true)),
        ),
        h(
          'ol',
          { class: 'steps' },
          h('li', null, h('span', { class: 'num' }, '01'), 'Tệp được nén, chia khối và mã hoá fountain — mỗi mã QR mang một tổ hợp khối khác nhau.'),
          h('li', null, h('span', { class: 'num' }, '02'), 'Máy gửi phát liên tục. Máy nhận bắt đầu quét lúc nào cũng được, lỡ khung nào cũng không sao.'),
          h('li', null, h('span', { class: 'num' }, '03'), 'Ghép đủ khối thì kiểm SHA-256 — tệp nhận được giống hệt bản gốc.'),
        ),
        h('p', { class: 'footer-note' }, 'Chạy hoàn toàn trong trình duyệt · dữ liệu không rời khỏi thiết bị'),
      );
    });
  }

  home();
}
