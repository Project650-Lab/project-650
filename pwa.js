'use strict';

(() => {
  const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)');
  const installed = () => standalone.matches || navigator.standalone === true;
  const local = location.protocol === 'file:';
  const workers = !local && window.isSecureContext ? navigator.serviceWorker : null;
  const get = id => document.getElementById(id);
  const updateBar = get('pwa-update');
  const apply = get('pwa-apply');
  let updateGuard = () => false;
  let registration;
  let deferredInstall;
  let status = '正在检查离线程序。';
  let persistence = '';
  let requestedUpdate = false;
  let busy = false;

  function send(worker, command) {
    return new Promise(resolve => {
      if (!worker) { resolve({ ok: false }); return; }
      const channel = new MessageChannel();
      const finish = result => { clearTimeout(timer); channel.port1.close(); resolve(result); };
      const timer = setTimeout(() => finish({ ok: false }), 15000);
      channel.port1.onmessage = event => finish(event.data);
      try { worker.postMessage(command, [channel.port2]); } catch { finish({ ok: false }); }
    });
  }

  function render() {
    const mode = local ? '本地文件入口' : installed() ? '独立应用窗口' : appleMobile ? '苹果设备浏览器' : '浏览器窗口';
    const value = get('pwa-mode');
    get('apple-install-guide').hidden = local || !appleMobile || installed();
    if (value) value.textContent = mode;
    const note = get('pwa-status');
    if (note) note.textContent = local ? '可直接从磁盘离线打开。安装需使用 HTTPS 版。' : !workers ? '此入口无法准备离线应用。请使用支持的浏览器和 HTTPS。' : status;
    const guide = get('pwa-guide');
    if (guide) guide.textContent = appleMobile && !installed() ? '在 Safari 点「共享 → 添加到主屏幕」，有「作为网页 App 打开」选项时请开启。再从主屏幕图标打开。' : installed() ? '你正在应用窗口中使用 Project 650。' : '在 Microsoft Edge 点地址栏的安装图标，或在浏览器菜单的「应用」中安装。';
    const persist = get('pwa-persistence');
    if (persist) persist.textContent = persistence;
    const install = get('pwa-install');
    if (install) install.hidden = !deferredInstall || installed();
    const repair = get('pwa-repair');
    if (repair) { repair.hidden = !workers; repair.disabled = busy; }
    const retain = get('pwa-retain');
    if (retain) retain.hidden = local || !navigator.storage?.persist;
    updateBar.hidden = !registration?.waiting || !workers?.controller;
    apply.disabled = busy || updateGuard();
  }

  async function checkCache() {
    if (!workers?.controller) { render(); return; }
    const result = await send(workers.controller, 'status');
    status = result.ok ? '程序已准备好，可离线使用。' : '离线程序不完整。联网后可尝试修复程序缓存。';
    render();
  }

  function watch(worker) {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'redundant') {
        if (workers.controller) get('pwa-update-message').textContent = '上次更新未完成，可继续使用当前版本。';
        else status = '程序下载未完成，请联网后重试。';
      }
      if (worker.state === 'installed') get('pwa-update-message').textContent = '新版本已下载。保存编辑后可应用更新。';
      render();
    });
  }

  async function register() {
    registration = await workers.register('./sw.js', { updateViaCache: 'none' });
    registration.addEventListener('updatefound', () => watch(registration.installing));
    watch(registration.installing);
    await checkCache();
  }

  apply.addEventListener('click', async () => {
    if (updateGuard() || busy || !registration?.waiting) return;
    busy = true;
    requestedUpdate = true;
    render();
    const result = await send(registration.waiting, 'activate');
    if (!result.ok) {
      requestedUpdate = false;
      get('pwa-update-message').textContent = result.busy ? '请保存并关闭 Project 650 的其他标签页或应用窗口后重试。' : '更新未完成，仍可继续使用当前版本。';
    }
    busy = false;
    render();
  });

  document.addEventListener('click', async event => {
    const id = event.target.closest('button')?.id;
    if (id === 'pwa-repair' && workers && !busy) {
      if (updateGuard()) { status = '请先保存或关闭正在编辑的表单。'; render(); return; }
      if (!window.confirm('尝试重新下载本站程序文件。成绩、草稿和恢复点仍存于原处。继续吗？')) return;
      busy = true;
      status = '正在检查并下载程序文件。';
      render();
      try {
        if (!registration) await register();
        const current = workers.controller;
        const result = current ? await send(current, 'repair') : { ok: false };
        await registration.update().catch(() => {});
        if (result.ok) status = '程序缓存已修复，可离线使用。';
        else if (!current) status = '已重新检查下载。请等待离线准备完成。';
        else status = '未能取得当前版本的全部程序文件，原缓存保留。若有待安装版本，请应用更新。';
      } catch { status = '程序缓存修复未完成，请检查网络后重试。'; }
      finally { busy = false; render(); }
    } else if (id === 'pwa-retain') {
      try {
        const retained = await navigator.storage.persisted() || await navigator.storage.persist();
        persistence = retained ? '浏览器已启用持久存储。仍请保留独立备份。' : '浏览器暂未授予持久存储。仍可使用，请保留独立备份。';
      } catch { persistence = '无法确认持久存储状态，请保留独立备份。'; }
      render();
    } else if (id === 'pwa-install' && deferredInstall) {
      const prompt = deferredInstall;
      deferredInstall = null;
      render();
      try { await prompt.prompt(); } catch { /* The browser menu is still available. */ }
    }
  });

  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstall = event; render(); });
  window.addEventListener('appinstalled', () => { deferredInstall = null; render(); });
  standalone.addEventListener?.('change', render);
  if (workers) {
    workers.addEventListener('controllerchange', () => {
      const reload = requestedUpdate && !updateGuard();
      requestedUpdate = false;
      if (reload) location.reload();
      else checkCache();
    });
    window.addEventListener('online', () => registration?.update().catch(() => {}));
    register().catch(() => { status = '离线程序未能准备，请联网后在此重试。'; render(); });
  }

  // The modal stays on the layout viewport. Only its scrollport yields to the keyboard.
  const exam = get('exam-dialog');
  const area = exam.querySelector('.exam-scroll');
  const root = document.documentElement;
  const phone = /iPhone|iPod/i.test(navigator.userAgent);
  exam.classList.toggle('native-keys', phone);

  function reveal(field, leaveNext = false) {
    if (!area.contains(field) || !area.clientHeight) return;
    const bounds = area.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const view = window.visualViewport;
    const top = Math.max(bounds.top, view?.offsetTop || 0) + 6;
    const bottom = Math.min(bounds.bottom, view ? view.offsetTop + view.height : Infinity) - 6;
    if (bottom <= top) return;
    if (rect.height > bottom - top && rect.top <= top && rect.bottom >= bottom) return;
    // Keep the following subject tappable without dismissing the number pad.
    const row = leaveNext && phone && field.closest('.subject-entry')?.nextElementSibling;
    const nextBottom = row && row.querySelector('input[name$="-raw"]')?.getBoundingClientRect().bottom;
    const end = nextBottom && nextBottom - rect.top <= bottom - top ? nextBottom : rect.bottom;
    const delta = rect.top < top || rect.height > bottom - top ? rect.top - top : Math.max(0, end - bottom);
    if (Math.abs(delta) >= 1) area.scrollTop += delta;
  }
  function focusEntry(field) {
    // Keep focus inside the initiating gesture, including validation from the bottom of the form.
    reveal(field, root.classList.contains('keyboard-open'));
    field.focus({ preventScroll: true });
  }
  if (window.visualViewport) {
    const viewport = window.visualViewport;
    const tools = get('entry-tools');
    let frame = 0;
    let previousField, previousHeight, previousTop;
    function updateViewport() {
      frame = 0;
      const field = document.activeElement;
      const editing = field?.matches('textarea, input[type=text], input[type=number], input:not([type])');
      const inExam = exam.open && !!area.clientHeight;
      const wasOpen = root.classList.contains('keyboard-open');
      // A field-to-field blur is not a keyboard close on iOS. Follow the actual occlusion.
      const tracking = editing || (wasOpen && (tools.contains(field) || (phone && inExam)));
      const zoomed = Math.abs(viewport.scale - 1) >= .02;
      const inset = tracking && !zoomed ? Math.max(0, innerHeight - viewport.height) : 0;
      const open = inset > 90;
      const height = Math.round(viewport.height);
      const top = Math.max(0, Math.round(viewport.offsetTop));
      const changed = field !== previousField || height !== previousHeight || top !== previousTop || wasOpen !== open;
      const needsRoom = field !== previousField || !wasOpen || height + top < previousHeight + previousTop;
      previousField = field;
      previousHeight = height;
      previousTop = top;
      root.classList.toggle('keyboard-open', open);
      root.classList.toggle('short-keyboard', open && height < 280);
      root.style.setProperty('--keyboard-inset', Math.round(inset) + 'px');
      root.style.setProperty('--visible-height', height + 'px');
      if (inExam) {
        // A transient pan can put the visual bottom beyond the layout viewport.
        exam.style.setProperty('--exam-bottom', Math.min(innerHeight, height + top) + 'px');
        if (open && editing && changed) reveal(field, needsRoom);
        return;
      }
      if (!editing || !open) return;
      const rect = field.getBoundingClientRect();
      const bottom = top + height - 6;
      if (field.matches('textarea') && rect.top <= top + 6 && rect.bottom >= bottom) return;
      const offset = rect.top < top + 6 || rect.height > height - 12 ? rect.top - top - 6 : Math.max(0, rect.bottom - bottom);
      if (Math.abs(offset) >= 1) window.scrollBy(0, offset);
    }
    const resize = () => {
      if (!frame) frame = requestAnimationFrame(updateViewport);
    };
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    document.addEventListener('focusin', resize);
    document.addEventListener('focusout', resize);
    exam.addEventListener('close', resize);
    resize();
  }
  window.Project650Pwa = { appleMobile, render, focusEntry, get busy(){ return busy; }, guard: callback => { updateGuard = callback; render(); } };
})();
