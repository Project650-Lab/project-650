'use strict';

const repair = document.getElementById('repair');
const status = document.getElementById('status');
repair.disabled = false;
status.textContent = navigator.onLine ? '准备就绪，可尝试重新下载。' : '当前离线。请联网后再点击重新下载，现有缓存和数据会保留。';

function askWorker(worker, command) {
  return new Promise(resolve => {
    if (!worker) { resolve({ ok: false }); return; }
    const channel = new MessageChannel();
    const finish = data => { clearTimeout(timeout); channel.port1.close(); resolve(data); };
    const timeout = setTimeout(() => finish({ ok: false }), 15000);
    channel.port1.onmessage = event => finish(event.data);
    try { worker.postMessage(command, [channel.port2]); } catch { finish({ ok: false }); }
  });
}

repair.addEventListener('click', async () => {
  if (location.protocol === 'file:' || !navigator.serviceWorker) {
    status.textContent = '此修复页需要用原 HTTPS 网址联网打开。本地文件可从发布包恢复。';
    return;
  }
  if (!navigator.onLine) {
    status.textContent = '当前离线。请联网后重试，现有缓存和数据会保留。';
    return;
  }
  repair.disabled = true;
  status.textContent = '正在检查并下载程序。';
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    await registration.update().catch(() => {});
    const installing = registration.installing;
    if (installing) await new Promise(resolve => {
      const finish = () => { clearTimeout(timeout); installing.removeEventListener('statechange', check); resolve(); };
      const check = () => { if (['installed', 'activated', 'redundant'].includes(installing.state)) finish(); };
      const timeout = setTimeout(finish, 15000);
      installing.addEventListener('statechange', check);
      check();
    });
    if (registration.waiting) {
      const result = await askWorker(registration.waiting, 'activate');
      status.textContent = result.ok ? '新版程序已准备。请打开 Project 650 核对。' : result.busy ? '请先关闭其他 Project 650 标签页和应用窗口，再重试。' : '新版程序未就绪。请检查网络后重试。';
    } else {
      const result = await askWorker(registration.active, 'repair');
      status.textContent = result.ok ? '程序缓存已修复。请打开 Project 650 核对。' : '无法取得完整程序。请检查网络后重试。';
    }
  } catch { status.textContent = '程序修复未完成。请检查网络后重试。'; }
  finally { repair.disabled = false; }
});
