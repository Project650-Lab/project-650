'use strict';
window.Project650Sync = function createSync(host) {
  const cloud = window.Project650Cloud;
  const model = window.Project650Model;
  const byId = id => document.getElementById('sync-' + id);
  const configured = cloud.configured && location.protocol !== 'file:' && window.isSecureContext;
  const fail = code => { throw new Error(code); };
  const bytes = new TextEncoder();
  const time = at => at ? new Date(at).toLocaleString('zh-CN', {hour12:false}) : '暂无';
  const metaKey = s => cloud.prefix + '.meta.' + s.uid;
  const digest = h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
  const validPending = p => p && typeof p === 'object' && Number.isSafeInteger(p.expected) &&
    p.expected >= 0 && digest(p.hash);
  function readMeta(s) {
    const m = cloud.record(metaKey(s));
    if (!m) return {};
    const known = ['auto','base','hash','last','consent','pending','paused','postponed','blocked','reset'];
    if (!Object.keys(m).length || Object.keys(m).some(k=>!known.includes(k)) ||
        ['paused','postponed','reset'].some(k=>k in m && typeof m[k] !== 'boolean') ||
        ('auto' in m && m.auto !== null && !cloud.uuid(m.auto)) ||
        ('pending' in m && m.pending !== null && !validPending(m.pending)) ||
        ('blocked' in m && m.blocked !== null && !digest(m.blocked)) ||
        (m.postponed && !m.paused)) fail('CORRUPT');
    const baseline = ['base','hash','last','consent'].some(k=>k in m);
    if (baseline && !(Number.isSafeInteger(m.base) && m.base>0 && digest(m.hash) && cloud.uuid(m.consent) &&
        typeof m.last === 'string' && Number.isFinite(Date.parse(m.last)))) fail('CORRUPT');
    if (!baseline && !('auto' in m || m.paused || m.pending)) fail('CORRUPT');
    return m;
  }
  function resetDevice() {
    host.ask('重置本机登录与同步状态？',
      '本浏览器中此项目的所有账户都需重新登录并核对两端。停止在途请求，但服务器可能已提交。保留能识别的待确认回执、考试、目标、备份和所有恢复点。不会清空云端。', '确认重置', () => {
      try {
        cloud.clearSession();
        reset();
        const prefix = cloud.prefix + '.meta.';
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith(prefix) || !cloud.uuid(key.slice(prefix.length))) continue;
          let pending;
          try { pending = cloud.record(key)?.pending; } catch { /* never reactivate damaged state */ }
          const kept = validPending(pending) ? {expected:pending.expected,hash:pending.hash} : null;
          localStorage.setItem(key,JSON.stringify({paused:true,reset:true,auto:null,pending:kept}));
        }
        mount();
        update('未登录','本机同步已暂停。请重新登录，先核对本机和云端。原有成绩和恢复点均保留。');
      } catch { update('同步失败','重置未完成。请检查存储权限，切勿清除网站数据。'); }
    });
  }
  function assertState(s) {
    cloud.check(s);
    readMeta(s);
  }
  function saveMeta(s, m) {
    assertState(s); // never silently repair or overwrite malformed metadata
    localStorage.setItem(metaKey(s), JSON.stringify(m));
  }
  const automatic = (s,m) => !!s && m.auto === s.sid;
  const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
  const limit = 1048576;
  // jsonb::text separates entries with ", " and key/value pairs with ": ".
  // Count structural separators only. PostgreSQL numeric expands exponential notation.
  function measure(data) {
    let extra = 0;
    const compact = JSON.stringify(data, (_,v) => {
      if (v && typeof v === 'object') {
        const length = Object.keys(v).length;
        extra += Math.max(0,length-1) + (Array.isArray(v) ? 0 : length);
      } else if (typeof v === 'number' && /e/i.test(String(v))) {
        const [mantissa, exponent] = Math.abs(v).toString().split('e');
        const digits = mantissa.replace('.','').length;
        const expanded = +exponent < 0 ? 1 - Number(exponent) + digits : Math.max(digits,Number(exponent)+1);
        extra += Math.max(0, expanded - Math.abs(v).toString().length);
      }
      return v;
    });
    const encoded = bytes.encode(compact);
    return {encoded,estimate:encoded.length+extra};
  }
  const official = data => ({...data,exams:data.exams.filter(e=>e.sample === false)});
  function counts(data) {
    const real = official(data).exams.length;
    return '正式 ' + real + ' 场 · 示例 ' + (data.exams.length-real) + ' 场';
  }
  async function validate(value) {
    let data;
    try {
      if (value?.version !== 1 || value.extensionVersion !== 1) fail('FORMAT');
      data = model.cleanData(value);
      if (canonical(data) !== canonical(value)) fail('FORMAT');
    } catch { fail('FORMAT'); }
    const {encoded,estimate} = measure(data);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoded)), x=>x.toString(16).padStart(2,'0')).join('');
    return {data,hash,estimate};
  }
  async function localCopy() {
    const wire = model.readWire();
    const env = model.unpack(wire);
    if (!env.data || env.issues.length || env.unsupported) fail('LOCAL');
    return {wire,at:env.lastChangeAt,original:env.data,...await validate(official(env.data))};
  }
  function history(s, mode, item) {
    return new Promise((resolve,reject) => {
      let closed = false, db, tx;
      const abort = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timeout);
        try { tx?.abort(); } catch { /* no confirmation means no replacement */ }
        db?.close();
        reject(new Error('ARCHIVE'));
      };
      const timeout = setTimeout(abort,5000);
      try {
        cloud.check(s);
        const open = indexedDB.open(metaKey(s)+'.recovery',1);
        open.onupgradeneeded = () => {
          if (closed) { open.transaction.abort(); return; }
          open.result.createObjectStore('copies',{keyPath:'id'});
        };
        open.onerror = open.onblocked = abort;
        open.onsuccess = () => {
          db = open.result;
          if (closed) { db.close(); return; }
          try {
            cloud.check(s);
            tx = db.transaction('copies',mode === 'save' || mode === 'delete' ? 'readwrite' : 'readonly');
            const table = tx.objectStore('copies');
            const operation = mode === 'save' ? table.add(item) : mode === 'delete' ? table.delete(item)
              : mode === 'keys' ? table.getAllKeys() : table.get(item);
            tx.onabort = tx.onerror = abort;
            tx.oncomplete = () => {
              if (closed) return;
              closed = true;
              clearTimeout(timeout);
              db.close();
              resolve(operation.result);
            };
          } catch { abort(); }
        };
      } catch { abort(); }
    });
  }
  async function protect(s, side, copy, revision) {
    const data = copy.original || copy.data;
    const id = [model.now(),side,revision,data.exams.length,model.id()].join('|');
    await history(s,'save',{id,data});
    cloud.check(s);
  }
  async function showHistory(s) {
    const entries = (await history(s,'keys')).reverse();
    cloud.check(s);
    const select = byId('copies');
    if (!select) return;
    const selected = select.value;
    select.replaceChildren(...entries.map(id => {
      const [at,source,rev,count] = id.split('|');
      return new Option(time(at) + ' · ' + source + ' · ' + count + ' 场 · r' + rev,id);
    }));
    if (entries.includes(selected)) select.value=selected;
    byId('history').hidden = !entries.length;
    byId('archive-note').textContent = '';
  }
  function listCopies(s) {
    if (!byId('panel')) return;
    void showHistory(s).catch(()=>{
      if (byId('archive-note') && sameSession(s)) byId('archive-note').textContent='恢复点读取失败或超时，请检查空间及存储权限。';
    });
  }
  function sameSession(s) {
    try { cloud.check(s); return true; } catch { return false; }
  }
  function manageCopy(mode) {
    const s = current(), id = byId('copies').value;
    if (!s || !id || working) return;
    const expected = model.readWire();
    const execute = async () => {
      if (!sameSession(s) || working) return;
      if (window.Project650Pwa?.busy) {
        update('待同步','程序正在更新或修复，请稍后再操作恢复点。');
        return;
      }
      working = true; draw(); window.Project650Pwa?.render();
      try {
        await navigator.locks.request(cloud.prefix+'.run',async()=>{
          cloud.check(s);
          const item = await history(s,'get',id);
          if (!item || item.id!==id) fail('ARCHIVE');
          cloud.check(s);
          if (mode === 'delete') await history(s,'delete',id);
          else {
            const copy = await validate(item.data);
            cloud.check(s);
            if (mode === 'export') { host.exportCopy(JSON.stringify(copy.data,null,2)); return; }
            const local = await localCopy();
            if (local.wire !== expected) fail('STALE');
            ready(s,local);
            await protect(s,'恢复前本机',local,readMeta(s).base || 0);
            ready(s,local);
            saveMeta(s,{...readMeta(s),paused:true,postponed:false,auto:null});
            await host.apply(copy.data,expected,()=>assertState(s),true);
            cloud.check(s);
            preview = null;
            update('未开启','本机恢复完成，已关闭自动同步。再次同步前请核对双方。');
          }
          cloud.check(s);
          listCopies(s);
        });
      } catch(error) {
        if (sameSession(s)) update('同步失败',messages[error.message] || messages.ARCHIVE);
      } finally { working=false; draw(); window.Project650Pwa?.render(); resumePolling(); }
    };
    if (mode === 'export') void execute();
    else host.ask(mode==='delete'?'删除这个同步恢复点？':'从恢复点恢复本机？',
      byId('copies').selectedOptions[0].textContent + '\n' + (mode==='delete' ?
      '仅删除本账户在此设备上的这个副本，无法撤销。请先独立导出。' :
      '会先保存当前本机版本，再替换本机考试、目标与主题。关闭自动同步，不改写云端。'),
      mode==='delete'?'确认删除':'确认恢复',execute);
  }
  function difference(a,b) {
    if (!b) return '云端尚无快照。首次上传需明确选择本机版本。';
    const left = new Map(a.exams.map(x=>[x.id,x]));
    const right = new Map(b.exams.map(x=>[x.id,x]));
    const common = [...left.keys()].filter(k=>right.has(k));
    const changed = common.filter(k=>canonical(left.get(k)) !== canonical(right.get(k))).length;
    const extra = [];
    if (canonical(a.settings) !== canonical(b.settings)) extra.push('目标或主题');
    if (canonical(a.plan) !== canonical(b.plan)) extra.push('目标计划');
    return '仅本机 ' + (left.size-common.length) + ' 场 · 仅云端 ' + (right.size-common.length) +
      ' 场 · 同场有变化 ' + changed + ' 场' + (extra.length ? '。另有差异：' + extra.join('、') : '');
  }
  const messages = {
    CORRUPT:'本机登录或同步状态损坏。请重置下方同步状态，再登录核对。请勿清除网站数据。',
    LOGIN:'邮箱或密码有误，或账户尚未确认。', EXPIRED:'登录已过期，请重新登录并确认同步方向。',
    SESSION:'会话不可用，请重新登录。', NETWORK:'网络或云端暂不可用，本机记录保留。',
    DENIED:'请求被拒绝。自动检查暂停。请核对项目和权限后点「立即同步」。', FORMAT:'数据格式或版本不兼容。已暂停，请确认两端版本及数据后点「立即同步」。',
    LOCAL:'本机数据异常，已暂停。请先备份并检查本机档案，再点「立即同步」。', SIZE:'同步快照超过 1 MiB。请先导出本机 JSON，精简后再同步。已停止自动重试，调整后可点「立即同步」。',
    ARCHIVE:'恢复点操作失败或超时，未继续覆盖。请检查空间和权限，重新查看列表后点「立即同步」。', BUSY:'请先完成编辑或关闭弹窗，再同步。',
    STALE:'账户或本机内容已变动，请重新检查。', RACE:'云端版本已变化，正在重新核对。',
    LOCK:'未取得可靠写入锁，已暂停同步。', STORAGE:'本机空间或存储权限不足，请保留 JSON 备份。修复后点「立即同步」。'
  };
  let status = '', note = '', remote = null, preview = null, working = false;
  let wakeAgain = false;
  // Page-local latch. Never change consent or clear a pending receipt on failure.
  let stopped = '';
  function halt(code) {
    stopped = code;
    stopTimer();
    retryAt = 0;
    wakeAgain = follow = rerun = false;
    update('同步失败', messages[code]);
  }
  const pollInterval = 30000;
  let retryAt = 0, suspended = false;
  const foreground = () => !suspended && !document.hidden;
  let timer, failures = 0, rerun = false, deferred = false, follow = false;
  const current = () => configured ? cloud.session() : null;
  function reset() {
    stopTimer(); retryAt = 0; stopped = "";
    preview = null; remote = null; status = ''; note = '';
    failures = 0; rerun = deferred = follow = false;
  }
  function draw() {
    let s, m = {}, damaged = false;
    try { s = current(); if (s) m = readMeta(s); }
    catch (err) { damaged = true; note = messages[err.message] || messages.STORAGE; }
    const warning = damaged ? '同步状态损坏' : status === '同步失败' && note === messages.SIZE ? '同步数据超限' :
      ['登录过期','存在冲突','同步失败'].includes(status) ? status : m.postponed ? '存在冲突' : '';
    byId('alert').hidden = !warning;
    byId('alert-text').textContent = warning === '存在冲突' ? '同步冲突' : warning;
    if (!byId('panel')) return;
    const on = automatic(s,m);
    const displayed = damaged ? warning : working ? '同步中' : !s ? '未登录' : status || (on ? '等待检查' : '未开启');
    const badge = byId('status');
    badge.textContent = displayed;
    badge.dataset.kind = displayed === '已同步' ? 'ok' : warning ? 'alert' : '';
    byId('account').textContent = s?.email || '尚未登录';
    byId('note').textContent = !configured ? (location.protocol === 'file:' ? '本地文件入口仅离线使用。请在已配置的安全站点登录。' :
      '候选版尚未配置云端，本机功能可正常使用。') : note || (s ? '本机独立保存，退出登录会关闭自动同步。' : '仅限已有账户。登录后先查看云端版本。');
    byId('login').hidden = !!s;
    byId('logout').hidden = !s;
    byId('login').querySelectorAll('input,button').forEach(el=>el.disabled = !configured || working || damaged);
    byId('reset').hidden = !configured;
    byId('auto').checked = on;
    const data = host.snapshot();
    const estimate = measure(official(data)).estimate;
    byId('stats').textContent = counts(data) + ' · 预计 ' + estimate.toLocaleString('zh-CN') +
      ' / 1,048,576 字节' + (estimate>limit ? ' · 超限，无法上传' : '') + '。示例仅保留在本机。';
    byId('stats').classList.toggle('over-limit',estimate>limit);
    for (const k of ['auto','now','restore','copy-restore','copy-delete','export']) byId(k).disabled = working || !s || damaged;
    byId('last').textContent = time(m.last);
    byId('base').textContent = m.base ? 'r' + m.base + (m.pending || ['待同步','等待联网','同步失败','存在冲突'].includes(status) ? ' · 待核对' : '') : '未关联';
    byId('remote').textContent = remote ? (remote.revision ? 'r' + remote.revision : '暂无记录') : '未检查';
    byId('review').hidden = damaged || !preview || !s || preview.sid !== s.sid;
    if (preview && !byId('review').hidden) {
      const {local,server,reason} = preview;
      const prefer = onlySamples(local,server) && !m.base;
      byId('heading').textContent = prefer ? '本机只有示例，建议采用云端' : reason;
      byId('local').textContent = counts(local.original) + ' · ' + time(local.at);
      byId('cloud').textContent = server.data ? counts(server.original) + ' · ' + time(server.updated_at) : '尚无记录';
      byId('diff').textContent = difference(local.data,server.data) +
        (server.original?.exams.some(e=>e.sample) ? '。旧云端含示例，差异只统计正式考试。' : '');
      byId('pull').disabled = !server.data || working;
      byId('push').disabled = working || prefer || local.estimate>limit;
      byId('push').hidden = reason === '恢复云端数据';
      byId('later').disabled = working;
    }
    if (!s || damaged) byId('history').hidden = true;
  }
  byId('handle').onclick = () => {
    const focusPanel = () => requestAnimationFrame(()=>{
      const panel=byId('panel');
      panel?.focus({preventScroll:true});
      panel?.scrollIntoView({block:'start'});
    });
    if (location.hash === '#settings') focusPanel();
    else {
      window.addEventListener('hashchange',focusPanel,{once:true});
      location.hash='#settings';
    }
  };
  function update(value, message = '') { status = value; note = message; draw(); }
  // A single deadline owns polling, edit debounce and retry. Never queue missed ticks.
  function stopTimer() {
    clearTimeout(timer);
    timer = null;
  }
  function eligible() {
    if (stopped || !configured || !foreground() || !navigator.onLine || preview) return false;
    const s = current();
    if (!s) return false;
    const m = readMeta(s);
    return automatic(s,m) && !m.postponed;
  }
  function schedule(ms = 650) {
    stopTimer();
    try {
      if (!eligible()) return;
      timer = setTimeout(() => {
        timer = null;
        try {
          if (eligible() && !working) void run('auto');
        } catch { draw(); }
      },Math.max(ms,retryAt-Date.now()));
    } catch { draw(); }
  }
  function resumePolling() {
    if (wakeAgain) { wakeAgain = false; wake(); }
    else if (follow) { follow = false; void run('review'); }
    else if (rerun) { rerun = false; schedule(); }
    else schedule(retryAt ? 0 : pollInterval);
  }
  // Serialize imports/restores with network acknowledgement, then take the business lock.
  // A stale acknowledgement must never re-enable uploads after a restore.
  async function withRestoreLock(commit) {
    if (!configured) return commit();
    const wait = new AbortController();
    const timeout = setTimeout(()=>wait.abort(),5000);
    let entered = false;
    try {
      return await navigator.locks.request(cloud.prefix+'.run',{signal:wait.signal},()=>{
        entered = true;
        clearTimeout(timeout);
        return commit();
      });
    } catch (err) {
      if (!entered && wait.signal.aborted && err.name === 'AbortError') {
        throw Object.assign(new Error('同步正在进行，尚未恢复。请待同步结束后重试。'),{code:'SYNC_WAIT'});
      }
      throw err;
    } finally { clearTimeout(timeout); }
  }
  function pauseForRestore() {
    if (!configured) return;
    let s,m;
    try {
      s = current();
      if (!s) return;
      m = readMeta(s);
    } catch (e) {
      if (e.message==='CORRUPT') return; // already fail-closed, allow local recovery
      throw e;
    }
    saveMeta(s,{...m,auto:null,paused:true,postponed:false});
    reset();
    update('未开启','恢复操作已暂停自动同步。请核对本机与云端，再决定是否同步。');
  }
  function changed() {
    if (!configured) return;
    try {
      const s = current();
      if (!s) return;
      const m = readMeta(s);
      preview = null;
      if (m.postponed) { update('存在冲突','已暂缓，请手动核对。'); return; }
      if (!automatic(s,m) && m.paused) { draw(); return; }
      if (stopped === 'SIZE' || stopped === 'LOCAL') stopped = '';
      if (stopped) { draw(); return; }
      update(automatic(s,m) ? (navigator.onLine ? '待同步' : '等待联网') : '未开启','本机已保存。');
      if (working) { rerun = true; return; }
      // The durable queue is the business snapshot itself compared to the last acknowledged hash.
      schedule();
    } catch { update('同步失败',messages.STORAGE); }
  }
  const onlySamples = (local,server) => local.original.exams.length>0 && !local.data.exams.length && !!server.data?.exams.length;
  function compare(s,local,server,reason) {
    preview = {sid:s.sid,local,server,reason};
    if (local.estimate>limit && reason !== '恢复云端数据') {
      update('同步失败',messages.SIZE);
      return;
    }
    update(server.data && reason !== '恢复云端数据' ? '存在冲突' : '等待确认','请在下方核对版本。暂缓期间不会覆盖任一端。');
  }
  function ready(s, local) {
    assertState(s);
    if (!host.ready()) fail('LOCK');
    if (host.busy()) fail('BUSY');
    if (model.readWire() !== local.wire) fail('STALE');
  }
  function acknowledge(s,m,server,hash) {
    m.base = server.revision; m.hash = hash; m.last = model.now();
    m.blocked = null; m.reset = false; m.pending = null; m.consent = s.sid; m.postponed = false;
    saveMeta(s,m);
    remote = {revision:m.base,updated_at:server.updated_at};
    preview = null;
    update('已同步',automatic(s,m) ? '已核对当前快照。' : '本次同步完成，自动同步仍关闭。');
  }
  async function reconcile(s, mode, choice) {
    let m = readMeta(s);
    if (mode === 'auto' && (!automatic(s,m) || m.postponed)) {
      if (automatic(s,m) && m.postponed) update('存在冲突','已暂缓，点击「立即同步」重新比较。');
      return;
    }
    if (mode !== 'check' && m.postponed) {
      m.postponed = false;
      saveMeta(s,m);
    }
    if (mode === 'enable') {
      m.auto = s.sid;
      saveMeta(s,m);
    }
    // A failed recovery preview must never turn into an automatic upload on reconnect.
    if (mode === 'restore') {
      m.paused = true;
      saveMeta(s,m);
    }
    if (!navigator.onLine) fail('NETWORK');
    if (mode === 'check') {
      remote = await cloud.read(s,false);
      update('未开启',remote.revision ? '云端已有快照。请先核对本机与云端。' : '云端尚无快照。登录不会自动上传。');
      return;
    }
    if (!host.ready()) fail('LOCK');
    if (host.busy()) fail('BUSY');
    deferred = false;
    const local = await localCopy();
    ready(s,local);
    if (mode==='auto' && m.blocked === local.hash) {
      halt('SIZE');
      return;
    }
    const clean = local.hash === m.hash;
    const trusted = m.consent === s.sid && !m.paused;
    if (mode === 'auto' && trusted && clean && !m.pending) {
      const head = await cloud.read(s,false);
      ready(s,local);
      if (!foreground() || !navigator.onLine) return;
      remote = head;
      if (remote.revision === m.base) {
        update('已同步','已核对云端版本。');
        return;
      }
    }
    if (mode==='auto' && (!foreground() || !navigator.onLine)) return;
    const row = await cloud.read(s,true);
    const original = row.revision ? (await validate(row.payload)).data : null;
    const server = original ? {...row,original,...await validate(official(original))} : row;
    const legacy = original && original.exams.length !== server.data.exams.length;
    ready(s,local);
    if (mode==='auto' && !foreground()) return;
    remote = {revision:row.revision,updated_at:row.updated_at};
    if (mode === 'restore' && !row.revision) {
      preview = null;
      update(automatic(s,m) ? '等待确认' : '未开启','云端没有可恢复的记录。');
      return;
    }
    if (choice && (choice.sid !== s.sid || choice.local.wire !== local.wire ||
        choice.local.hash !== local.hash || choice.server.revision !== row.revision || choice.server.hash !== server.hash)) {
      mode = 'review';
    }
    // Identical validated data needs no overwrite, even after the browser replays a lost POST.
    if (server.hash === local.hash) {
      m.paused = false;
      acknowledge(s,m,server,local.hash);
      return;
    }
    // A timeout can lose the response after commit. Only the exact next revision and digest acknowledge it.
    if (m.pending && m.pending.expected+1 === row.revision && m.pending.hash === server.hash && trusted) {
      m.base = row.revision; m.hash = server.hash; m.pending = null;
      saveMeta(s,m);
    }
    let direction = mode === 'push' || mode === 'pull' ? mode : '';
    if (direction === 'push' && onlySamples(local,server) && !m.base) direction = '';
    if (!direction && !legacy && !onlySamples(local,server) && trusted && mode !== 'restore' && mode !== 'review' && local.wire !== null) {
      if (row.revision === m.base && server.hash === m.hash && local.hash !== m.hash) direction = 'push';
      else if (row.revision > m.base && local.hash === m.hash && !m.pending) direction = 'pull';
    }
    if (!direction) {
      m.paused = true;
      if (local.estimate>limit) m.blocked=local.hash;
      saveMeta(s,m);
      compare(s,local,server,mode === 'restore' ? '恢复云端数据' : mode === 'review' ? '版本已变化，请重新选择' :
        !trusted && !m.base ? '首次同步 · 核对两端' : '请决定保留哪一版');
      return;
    }
    if (direction === 'pull') {
      if (!server.data) fail('STALE');
      const merged = await validate({...server.data,exams:[...server.data.exams,...local.original.exams.filter(e=>e.sample)]});
      ready(s,local);
      await protect(s,'本机',local,m.base || 0);
      ready(s,local);
      await host.apply(merged.data,local.wire,()=>assertState(s));
      cloud.check(s);
      m.paused = false;
      acknowledge(s,m,server,server.hash);
    } else {
      if (local.estimate>limit || (mode==='auto' && m.blocked===local.hash)) {
        saveMeta(s,{...m,blocked:local.hash});
        fail('SIZE');
      }
      if (row.revision) await protect(s,'云端',server,row.revision);
      ready(s,local);
      m.pending = {expected:row.revision, hash:local.hash};
      saveMeta(s,m);
      let result;
      try { result = await cloud.write(s,row.revision,local.data); }
      catch (err) {
        if (err.message === 'SIZE') saveMeta(s,{...m,blocked:local.hash});
        throw err;
      }
      m.paused = false;
      acknowledge(s,m,result,local.hash);
      if (model.readWire() !== local.wire) {
        update('待同步','上传期间本机有新修改，已保留下一份快照。');
        rerun = true;
      }
    }
    listCopies(s);
  }
  async function run(mode, choice, credentials) {
    if (!configured) return;
    if (working) { if (mode === 'auto') rerun = true; return; }
    let s, epoch;
    try {
      epoch = cloud.generation();
      s = current();
      if (mode !== 'login' && !s) return;
      if (mode === 'auto' && stopped) return;
      if (mode !== 'auto') stopped = '';
      if (!navigator.locks?.request) fail('LOCK');
      stopTimer(); retryAt = 0;
      working = true; draw();
      window.Project650Pwa?.render();
      // Serialize refresh-token rotation and sync metadata, never hold the local data lock over HTTP.
      await navigator.locks.request(cloud.prefix + '.run', async () => {
        if (mode === 'auto' && !eligible()) return;
        if (mode === 'login') {
          reset();
          s = await cloud.login(credentials.email, credentials.password,epoch);
          credentials = null;
          mode = 'check';
          listCopies(s);
        }
        s = cloud.check(s);
        if (mode === 'disable') {
          saveMeta(s,{...readMeta(s), auto:null});
          reset(); update('未开启','已关闭自动同步，两端数据均保留。');
          return;
        }
        await reconcile(s,mode,choice);
      });
      failures = 0;
      retryAt = 0;
    } catch (error) {
      let code = error.message;
      if (error.name === 'QuotaExceededError' || error.name === 'SecurityError') code = 'STORAGE';
      try {
        if (epoch !== undefined && epoch !== cloud.generation() || s && !sameSession(s)) return;
        if (code === 'EXPIRED' && s) { cloud.logout(s,false); reset(); update('登录过期',messages.EXPIRED); return; }
        const on = s && automatic(s,readMeta(s));
        if (code === 'RACE' && s) {
          preview = null;
          follow = true;
        }
        if (s && ['FORMAT','DENIED','ARCHIVE','LOCAL','SIZE','STORAGE'].includes(code)) {
          halt(code);
          return;
        }
        if (on && ['BUSY','STALE','NETWORK'].includes(code)) {
          deferred = code === 'BUSY';
          retryAt = !deferred && navigator.onLine ?
            Date.now() + Math.min(120000,2000 * 2 ** Math.min(failures++,6) + Math.random()*500) : 0;
        }
        update(code === 'NETWORK' && !navigator.onLine ? '等待联网' : code === 'BUSY' ? '待同步' : '同步失败',
          messages[code] || '未能安全完成同步。请检查本机空间、写入权限和云端配置。');
      } catch { update('同步失败',messages.STORAGE); }
    } finally {
      working = false;
      draw();
      window.Project650Pwa?.render();
      resumePolling();
    }
  }

  const consent = '示例考试留在本机。同步全部正式考试（含分数、排名、人数和复盘）、目标计划和主题。云端按账户保存，在该项目中可由管理员读取。不会上传密码、令牌、本地备份、隔离原件或恢复点。不同账户共用本机档案，换号请先核对归属。';
  function confirmMode(mode) {
    const s = current();
    if (!s) return;
    host.ask(mode === 'enable' ? '开启自动同步？' : '立即同步？',s.email + '\n' + counts(host.snapshot()) + '\n' + consent, '确认并核对', () => {
      if (sameSession(s)) void run(mode);
    });
  }
  function resolveConflict(direction) {
    const p = preview, s = current();
    if (!p || p.sid !== s?.sid) return;
    const local = direction === 'push';
    const operation = local ? (p.server.data ? '使用本机版本覆盖云端' : '上传本机版本') : '使用云端版本替换本机';
    host.ask(operation + '？',current().email + '\n' + consent +
      '\n将整份替换，含删除结果。覆盖前会在此设备保留被替换版本的独立恢复点。', '确认' + (local ? '上传' : '恢复'),()=>{
        if (sameSession(s)) void run(direction,p);
      });
  }
  function mount() {
    const box = byId('panel');
    if (!box) { draw(); return; }
    box.innerHTML = `
      <header class="sync-head"><div><h2>云端同步</h2><p id="sync-account"></p></div><span id="sync-status" role="status"></span></header>
      <p id="sync-note" class="form-note" aria-live="polite"></p>
      <p id="sync-stats" class="form-note"></p>
      <form id="sync-login">
        <label class="field"><span>邮箱</span><input id="sync-email" type="email" inputmode="email" autocomplete="username" placeholder="输入登录邮箱" required maxlength="254"></label>
        <label class="field"><span>密码</span><input id="sync-password" type="password" autocomplete="current-password" placeholder="输入密码" required maxlength="256"></label>
        <button class="button primary" type="submit">登录</button>
      </form>
      <div class="sync-toggle"><label><input type="checkbox" role="switch" id="sync-auto">自动同步</label><button type="button" class="button quiet" id="sync-logout" hidden>退出登录</button></div>
      <div class="sync-meta"><div>本机基准<strong id="sync-base"></strong></div><div>云端版本<strong id="sync-remote"></strong></div><div>最近同步<strong id="sync-last"></strong></div></div>
      <div class="sync-buttons"><button class="button primary" id="sync-now">立即同步</button><button class="button" id="sync-restore">从云端恢复</button></div>
      <div id="sync-review" hidden>
        <h3 id="sync-heading"></h3>
        <div class="sync-pair"><div>本机修改<strong id="sync-local"></strong></div><div>云端写入<strong id="sync-cloud"></strong></div></div>
        <p id="sync-diff"></p><p class="form-note">整份替换，不自动合并。被覆盖的版本先保存到本机独立恢复点。</p>
        <div class="sync-buttons"><button id="sync-push" class="button">保留本机</button><button id="sync-pull" class="button">采用云端</button><button id="sync-later" class="button quiet">暂缓处理</button></div>
      </div>
      <p id="sync-archive-note" class="form-note" role="status"></p>
      <details id="sync-history" class="data-details" hidden><summary>同步恢复点 · 仅此设备</summary>
        <p class="form-note">按账户保存在浏览器。导出后可用下方 JSON 导入预览恢复。不会随同步上传。</p>
        <label class="field"><span>选择版本</span><select id="sync-copies"></select></label><div class="sync-buttons">
          <button class="button" id="sync-export">导出恢复点</button>
          <button class="button" id="sync-copy-restore">恢复到本机</button>
          <button class="button quiet" id="sync-copy-delete">删除此点</button>
        </div>
      </details>
      <p class="form-note sync-foot">默认关闭 · 仅在可信的私人设备登录。退出不会删除本机档案。请定期另存 JSON。</p>
      <button type="button" class="text-button" id="sync-reset">重置本机登录与同步状态</button>`;
    byId('login').onsubmit = event => {
      event.preventDefault();
      const email = byId('email').value.trim(), password = byId('password').value;
      byId('password').value = '';
      void run('login',null,{email,password});
    };
    byId('logout').onclick = () => {
      try { const s=current(); if (s) cloud.logout(s); reset(); mount(); update('未登录','已退出本机。网络中断时服务端会话可能仍有效。'); }
      catch { update('同步失败',messages.STORAGE); }
    };
    byId('auto').onchange = event => {
      const enable = event.target.checked;
      draw();
      if (enable) confirmMode('enable'); else void run('disable');
    };
    byId('now').onclick = () => {
      const s = current();
      if (!s) return;
      if (readMeta(s).consent !== s.sid) confirmMode('once'); else void run('once');
    };
    byId('restore').onclick = () => void run('restore');
    byId('push').onclick = () => resolveConflict('push');
    byId('pull').onclick = () => resolveConflict('pull');
    byId('later').onclick = () => {
      const s = current();
      if (!s || preview?.sid !== s.sid) return;
      try {
        saveMeta(s,{...readMeta(s),paused:true,postponed:true});
        preview = null;
        update('存在冲突','已暂缓，点击「立即同步」重新比较。');
      } catch { update('同步失败',messages.STORAGE); }
    };
    byId('reset').onclick = resetDevice;
    byId('export').onclick = () => manageCopy('export');
    byId('copy-delete').onclick = () => manageCopy('delete');
    byId('copy-restore').onclick = () => manageCopy('restore');
    draw();
    try { const s = current(); if (s) listCopies(s); } catch { draw(); }
  }
  function wake() {
    stopTimer();
    if (!configured || !foreground() || !navigator.onLine) return;
    if (working) { wakeAgain = true; return; }
    try {
      const s = current();
      if (!s) return;
      const m = readMeta(s);
      if (m.postponed) { update('存在冲突','已暂缓，请手动核对。'); return; }
      if (automatic(s,m)) schedule(0);
      else draw(); // login and manual actions perform their own explicit checks
    } catch { update('同步失败',messages.STORAGE); }
  }
  if (configured) {
    window.addEventListener('online',wake);
    window.addEventListener('offline',()=>{stopTimer(); retryAt=0;});
    window.addEventListener('pagehide',()=>{suspended=true;stopTimer();});
    window.addEventListener('pageshow',event=>{
      const resume = suspended || event.persisted;
      suspended=false;
      if (resume && !document.hidden) wake();
    });
    document.addEventListener('visibilitychange',()=>{if (document.hidden) stopTimer(); else { suspended=false; wake(); }});
    window.addEventListener('storage',event=>{
      if (event.key === cloud.authKey || event.key === cloud.barrier || event.key === null) {
        cloud.cancelInvalid();
        // Token rotation keeps the same account and consent, and should not start a refresh loop.
        if (event.key === cloud.authKey && event.oldValue && event.newValue) {
          try { if (JSON.parse(event.oldValue).sid === current()?.sid && JSON.parse(event.oldValue).uid === current()?.uid) { draw(); return; } } catch { /* reload */ }
        }
        reset(); mount();
        if (working) wakeAgain = true; else wake();
      }
      else if (event.key === model.key) changed();
      else if (event.key?.startsWith(cloud.prefix + '.meta.')) {
        try {
          const s = current();
          if (s && event.key===metaKey(s)) {
            const m=readMeta(s);
            if (!automatic(s,m) || m.postponed) { stopTimer(); preview=null; status=m.postponed?'存在冲突':'未开启'; note=''; }
            else if (!timer && !working && !preview) schedule(pollInterval);
          }
        } catch { stopTimer(); }
        draw();
      }
    });
    document.addEventListener('close',()=>{ if (deferred) { deferred = false; schedule(); } },true);
  }
  return { mount, changed, wake, withRestoreLock, pauseForRestore, get working(){return working;} };
};
