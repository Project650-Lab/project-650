'use strict';
window.Project650Cloud = (() => {
  const { url, publishableKey } = window.Project650CloudConfig || {};
  // A copied package must not activate the wrong backend on either Pages origin.
  const validUrl = typeof url === 'string' && /^https:\/\/[a-z0-9]{12,40}\.supabase\.co$/.test(url);
  const backend = validUrl && new URL(url).hostname;
  const isLab = backend === 'ipdougvpswdilscvdtdn.supabase.co';
  const loopback = ['127.0.0.1','localhost'].includes(location.hostname);
  const allowedOrigin = loopback ? isLab :
    location.protocol === 'https:' && location.host === (isLab ? 'project650-lab.github.io' : 'qal12sa.github.io');
  const configured = allowedOrigin && validUrl &&
    /^sb_publishable_[A-Za-z0-9_-]{16,160}$/.test(publishableKey);
  const prefix = 'project650.sync.v1.' + (configured ? new URL(url).hostname : 'offline');
  const authKey = prefix + '.auth';
  const barrier = prefix + '.generation';
  const generation = () => localStorage.getItem(barrier) || '';
  const fail = code => { throw new Error(code); };
  const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
  const token = v => typeof v === 'string' && v.length > 0 && v.length <= 32768 && !/\s/.test(v);
  function record(key) {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    let value;
    try { value = JSON.parse(raw); } catch { fail('CORRUPT'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('CORRUPT');
    return value;
  }
  function valid(s) {
    return uuid(s.sid) && uuid(s.uid) && token(s.access) && token(s.refresh) &&
      typeof s.email === 'string' && /^[^@\s]+@[^@\s]+$/.test(s.email) &&
      Number.isSafeInteger(s.expires) && s.expires > 0 &&
      (s.generation === undefined || s.generation === '' || uuid(s.generation));
  }
  function session() {
    if (!configured) return null;
    const s = record(authKey);
    if (!s) return null;
    if (!valid(s) || (s.generation ?? '') !== generation()) fail('CORRUPT');
    return s;
  }
  function check(s) {
    const active = session();
    if (!s || active?.sid !== s.sid || active.uid !== s.uid) fail('STALE');
    return active;
  }
  const requests = new Map();
  function cancelInvalid() {
    for (const [controller, context] of requests) {
      if (context.revoke) continue;
      try {
        const active = session();
        if (context.epoch === generation() && (active?.sid || null) === context.sid && (active?.uid || null) === context.uid) continue;
      } catch { /* a damaged session cannot authorize outstanding work */ }
      controller.abort();
    }
  }
  function clearSession() {
    const epoch = crypto.randomUUID();
    try {
      try { localStorage.setItem(barrier,epoch); }
      catch (error) {
        if (error.name !== 'QuotaExceededError') throw error;
        localStorage.removeItem(authKey);
        localStorage.setItem(barrier,epoch);
      }
      localStorage.removeItem(authKey);
    } finally { cancelInvalid(); }
  }
  async function send(path, body, s = null, revoke = false) {
    if (s && !revoke) check(s);
    const controller = new AbortController();
    requests.set(controller,{sid:s?.sid || null,uid:s?.uid || null,epoch:generation(),revoke});
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const headers = { apikey:publishableKey, Accept:'application/json' };
      if (s && !path.includes('grant_type=refresh_token')) headers.Authorization = 'Bearer ' + s.access;
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(url + path, {
        method:body ? 'POST' : 'GET', headers, body:body ? JSON.stringify(body) : undefined,
        cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:controller.signal
      });
      if (!response.ok) {
        if (response.status === 413) fail('SIZE');
        if ([408,429].includes(response.status) || response.status >= 500) fail('NETWORK');
        if (path.includes('grant_type=password')) fail('LOGIN');
        if (path.includes('grant_type=refresh_token')) fail('EXPIRED');
        if (response.status === 401) fail('ACCESS');
        const detail = await response.json().catch(()=>null);
        if (detail?.code === '22001' || detail?.message === 'P650_SIZE') fail('SIZE');
        fail('DENIED');
      }
      return response.status === 204 ? null : await response.json();
    } catch (error) {
      if (['LOGIN','EXPIRED','ACCESS','DENIED','SIZE'].includes(error.message)) throw error;
      fail('NETWORK');
    } finally {
      clearTimeout(timeout);
      requests.delete(controller);
    }
  }
  function store(result, prior, epoch) {
    if (epoch !== generation()) fail('STALE');
    if (prior) {
      check(prior);
      if (result?.user?.id !== prior.uid) fail('EXPIRED');
    } else if (session()) fail('STALE');
    const s = {sid:prior?.sid || crypto.randomUUID(),uid:result?.user?.id,email:result?.user?.email,
      access:result?.access_token,refresh:result?.refresh_token,expires:Date.now()+Number(result?.expires_in)*1000,generation:epoch};
    if (!valid(s) || result.user.is_anonymous || !(result.expires_in > 0)) fail('SESSION');
    localStorage.setItem(authKey,JSON.stringify(s));
    check(s);
    return s;
  }
  async function login(email,password,epoch) {
    if (!configured || generation() !== epoch || session()) fail('STALE');
    return store(await send('/auth/v1/token?grant_type=password',{email,password}),null,epoch);
  }
  function logout(s,revoke = true) {
    check(s);
    clearSession();
    if (revoke) void send('/auth/v1/logout?scope=local',{},s,true).catch(()=>{});
  }
  async function api(sessionRef,path,body) {
    let s = check(sessionRef);
    for (let i=0;i<2;i++) {
      if (i || s.expires <= Date.now()+60000) {
        const epoch = generation();
        // The refresh endpoint uses the public key and refresh token, not the expired bearer.
        const refreshed = await send('/auth/v1/token?grant_type=refresh_token',{refresh_token:s.refresh},s);
        s = store(refreshed,s,epoch);
      }
      try {
        const value = await send('/rest/v1/'+path,body,s);
        check(s);
        return value;
      } catch (error) {
        if (error.message !== 'ACCESS') throw error;
        if (i) fail('EXPIRED');
        s = check(s);
      }
    }
  }
  async function read(s, full) {
    const fields = 'user_id,revision,updated_at' + (full ? ',payload' : '');
    const rows = await api(s, 'project650_sync?select=' + fields + '&user_id=eq.' + encodeURIComponent(s.uid));
    if (!Array.isArray(rows) || rows.length > 1) fail('FORMAT');
    if (!rows.length) return { revision:0, updated_at:null };
    const row = rows[0];
    if (row.user_id !== s.uid || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        !Number.isFinite(Date.parse(row.updated_at))) fail('FORMAT');
    return row;
  }
  async function write(s, expected, snapshot) {
    const result = await api(s, 'rpc/project650_save', {expected_revision:expected,snapshot});
    if (result?.status === 'conflict') fail('RACE');
    if (result?.status !== 'ok' || result.revision !== expected + 1 || !Number.isFinite(Date.parse(result.updated_at))) fail('NETWORK');
    return result;
  }
  return { configured, prefix, authKey, barrier, generation, cancelInvalid, clearSession, record, uuid, session, check, login, logout, read, write };
})();
