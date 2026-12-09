import { mountSender } from './sender.js';
import { mountReceiver } from './receiver.js';

export function start(): void {
  const app = document.getElementById('app')!;
  let cleanup: (() => void) | null = null;

  function clear(): void {
    if (cleanup) cleanup();
    cleanup = null;
    app.innerHTML = '';
  }

  function showRoles(): void {
    clear();
    const h1 = document.createElement('h1');
    h1.textContent = 'AirGap Transfer';
    const p = document.createElement('p');
    p.textContent = 'Truyền file qua mã QR — không cần mạng. Chọn vai trò:';
    const btnSend = document.createElement('button');
    btnSend.textContent = 'Gửi file';
    const btnRecv = document.createElement('button');
    btnRecv.textContent = 'Nhận file';
    btnSend.onclick = () => { clear(); cleanup = mountSender(app, showRoles); };
    btnRecv.onclick = () => { clear(); cleanup = mountReceiver(app, showRoles); };
    app.append(h1, p, btnSend, btnRecv);
  }

  showRoles();
}
