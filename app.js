'use strict';

(() => {
  const model = window.Project650Model;
  const charts = window.Project650Charts;
  const insights = window.Project650Insights;
  const pwa = window.Project650Pwa;
  if (!model || !charts || !insights || !pwa) return;
  const { subjects } = model;
  const get = id => document.getElementById(id);
  const main = get('main');
  const form = get('exam-form');
  const examDialog = get('exam-dialog');
  const confirmDialog = get('confirm-dialog');
  const drawer = get('detail-drawer');
  const moreMenu = get('more-menu');
  const moreToggle = get('more-toggle');
  const fileDialog = get('file-dialog');
  const pages = { dashboard: '首页概览', exams: '考试管理', analysis: '成绩分析', compare: '历史对比', goals: '目标管理', archive: '成长档案', settings: '设置中心' };
  const state = { page: '', from: '', to: '', filter: 'all', subject: 'total', rank: 'total', older: null, newer: null, editing: null, recoveryFile: [], cleanups: [], goalDirty: false, goalBase: null };
  const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  const fmt = v => v == null ? '—' : formatter.format(v);
  const percent = v => v == null ? '—' : `${fmt(v)}%`;
  const attainment = v => v != null && v < 100 && model.round(v) >= 100 ? '<100%' : v > 100 && model.round(v) <= 100 ? '>100%' : percent(v);
  const points = v => v == null ? '—' : `${fmt(v)} 分`;
  const delta = (v, ending = '') => v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}${ending}`;
  const difference = (a, b) => a == null || b == null ? null : model.round(a - b);
  const tone = v => v > 0 ? 'positive' : v < 0 ? 'negative' : 'muted';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const getRank = (exam, field, subject = 'total') => (subject === 'total' ? exam : exam.subjects[subject])[field];
  const rankText = (rank, size) => rank == null ? '—' : size == null ? `第 ${fmt(rank)} 名` : `第 ${fmt(rank)} / ${fmt(size)} 名`;
  const valueFor = (exam, subject) => subject === 'total' ? model.total(exam) : model.score(exam, subjects.find(s => s.id === subject));
  const maxFor = (exam, subject) => subject === 'total' ? model.maxTotal(exam) : exam.subjects[subject].max;
  function scoreSeries(exams, subject) {
    const inputs = exams.map(exam => valueFor(exam, subject));
    const mixed = new Set(exams.filter((_, i) => inputs[i] !== null).map(exam => model.scale(exam, subject))).size > 1;
    return { mixed, values: mixed ? inputs.map((value, i) => model.rate(value, maxFor(exams[i], subject))) : inputs };
  }
  const sampleBadge = exam => ` <span class="badge trust-${exam.trust}">${model.trust[exam.trust]}</span>`;
  const sampleName = exam => `${escape(exam.name)}${sampleBadge(exam)}`;
  const detailLink = exam => `<button class="text-button" type="button" data-action="detail" data-id="${escape(exam.id)}">${escape(exam.name)}</button>`;
  const labelFor = id => id === 'total' ? '总分' : subjects.find(s => s.id === id).label;
  const table = (head, rows, layout = '') => `<div class="table-scroll ${layout}" tabindex="0" role="region" aria-label="数据表格"><table><thead><tr>${head.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((cell, i) => i === 0 ? `<th scope="row">${cell}</th>` : cell === null ? '<td class="not-applicable"></td>' : `<td><span class="cell-label" aria-hidden="true">${escape(head[i])}</span>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const summary = (label, value, note = '', style = '') => `<article class="card metric"><h2>${label}</h2><div class="metric-value ${style}">${value}</div><p>${note}</p></article>`;
  const panel = (name, sub, content, classes = '') => `<section class="card panel ${classes}"><header class="panel-head"><div><h2>${name}</h2>${sub ? `<p>${sub}</p>` : ''}</div></header>${content}</section>`;
  const heading = (title, sub, action = '') => `<div class="page-heading"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${action}</div>`;
  const action = (name, label, style = '') => `<button type="button" class="button ${style}" data-action="${name}">${label}</button>`;
  const empty = (message, link = '') => `<div class="empty"><span class="empty-mark" aria-hidden="true">◫</span><p>${message}</p>${link}</div>`;
  const dot = (label, style = '') => `<span><i class="legend-dot ${style}"></i>${label}</span>`;
  const details = (label, content) => `<details class="data-details"><summary>${label}</summary>${content}</details>`;
  const chartCanvas = (id, label) => `<canvas id="${id}" class="plot" role="img" aria-label="${label}"></canvas>`;
  const subjectSelect = (id, text, selected) => `<label class="field compact"><span>${text}</span><select id="${id}">${['total', ...subjects.map(s => s.id)].map(key => `<option value="${key}"${selected === key ? ' selected' : ''}>${labelFor(key)}</option>`).join('')}</select></label>`;

  let envelope = model.unpack('');
  let wire = null;
  let writeMode = 'checking';
  let storageError = '';
  let sessionExportAt = null;
  let sessionExportedThrough = null;
  let checkingLock = false;
  let pendingWrites = 0;
  let examSaving = false;
  let importAttempt = 0;
  let sync;
  const data = () => envelope.data ?? model.emptyData();
  const canWrite = () => writeMode === 'ready' && !storageError && !envelope.unsupported;
  const canEdit = () => canWrite() && envelope.data !== null;
  const lastExport = () => [sessionExportAt, envelope.lastExportAt].filter(Boolean).sort().at(-1);
  const dateTime = at => Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function refresh() {
    try {
      wire = model.readWire();
      envelope = model.unpack(wire);
      storageError = '';
    } catch { storageError = '无法读取浏览器存储。请检查浏览器设置，并尝试从独立 JSON 备份恢复。'; }
  }
  refresh();
  let toastTimer;
  function toast(message, error = false) {
    const box = get('toast');
    clearTimeout(toastTimer);
    box.textContent = message;
    box.className = error ? 'visible error' : 'visible';
    toastTimer = setTimeout(() => { box.className = ''; }, error ? 8500 : 5500);
  }
  async function mutate(change, { recovery = false, expected, message, changeData = false, quiet = false, preserveHistory = false, fromCloud = false, deleteOriginalIndex } = {}) {
    if (!canWrite() || (!canEdit() && !recovery)) {
      const error = new Error('当前处于只读状态。请查看页面顶部的提示。');
      if (quiet) throw error;
      toast(error.message, true);
      return false;
    }
    const controller = new AbortController();
    let timer;
    let acquired = false;
    let dataChanged = false;
    pendingWrites += 1;
    pwa.render();
    try {
      const commit = () => {
        timer = setTimeout(() => controller.abort(), 5000);
        return model.locked(() => {
          acquired = true;
          const latestWire = model.readWire();
          if (expected !== undefined && latestWire !== expected) throw new Error('另一个页面已更新数据。请刷新预览后再试。');
          const latest = model.unpack(latestWire);
          if (latest.unsupported || (!latest.data && !recovery)) throw new Error('最新数据无法安全写入。请先查看恢复提示。');
          const next = change(latest);
          dataChanged = !same(latest.data, next.data);
          const kept = latest.originals.filter((_, index) => index !== deleteOriginalIndex);
          const added = new Set([...next.originals, ...(latest.issues.length && latestWire !== null ? [latestWire] : [])]);
          for (const original of kept) added.delete(original);
          next.originals = [...kept, ...added];
          if (changeData) next.lastChangeAt = model.now();
          if (recovery && !fromCloud) sync?.pauseForRestore();
          return model.commit(next, { preserveHistory });
        }, controller.signal);
      };
      const result = recovery && sync && !fromCloud
        ? await sync.withRestoreLock(commit) : await commit();
      // 其他页面可能在锁释放之后已提交，采用最新视图。
      wire = result.wire;
      envelope = model.unpack(wire);
      refresh();
      render();
      if (dataChanged && !fromCloud) sync?.changed();
      const capacityNotice = result.discardedHistory ? `已移出 ${result.discardedHistory} 份最早的自动恢复点。当前成绩、手动备份和隔离原件按本次操作保留。` : '';
      if (message || capacityNotice) toast([message, capacityNotice].filter(Boolean).join(' '));
      return true;
    } catch (error) {
      if (error.code === 'SYNC_WAIT') {
        if (quiet) throw error;
        toast(error.message, true);
        return false;
      }
      if (!acquired) writeMode = 'readonly';
      refresh();
      render();
      const failure = !acquired ? new Error(error.name === 'AbortError' ? '等候写入锁超时。已进入只读模式，可重新检测后保存。' : '无法取得可靠的写入锁。已进入只读模式，可重新检测后保存。') : error;
      if (quiet) throw failure;
      toast(failure.message, true);
      return false;
    } finally { clearTimeout(timer); pendingWrites -= 1; pwa.render(); }
  }

  async function checkWriteLock(showResult = false) {
    if (checkingLock || pendingWrites) return;
    checkingLock = true;
    showLockState();
    const probe = new AbortController();
    const timeout = setTimeout(() => probe.abort(), 5000);
    try {
      await model.locked(() => true, probe.signal);
      writeMode = 'ready';
    } catch { writeMode = 'readonly'; }
    finally {
      clearTimeout(timeout);
      checkingLock = false;
      refresh();
      render();
      if (showResult) {
        const message = canWrite() ? '写入权限已恢复，可继续保存。' : '当前仍无法安全写入，可先导出备份或草稿。';
        if (examDialog.open) {
          get('exam-lock-status').textContent = message;
          (canEdit() ? get('exam-save') : get('exam-retry-lock')).focus();
        } else toast(message, !canWrite());
      }
    }
  }
  function showLockState() {
    get('lock-warning').hidden = writeMode !== 'readonly';
    get('retry-lock').disabled = checkingLock;
    if (!examDialog.open) return;
    const writable = canEdit();
    get('exam-dialog-title').textContent = state.editBase.existing ? (writable ? '编辑考试' : '查看考试') : '新增考试';
    get('exam-retry-lock').hidden = writeMode !== 'readonly' && !storageError && !checkingLock;
    get('exam-retry-lock').disabled = checkingLock || examSaving;
    get('exam-save').disabled = !writable || examSaving;
    if (writable && state.editBase.openedReadonly) {
      get('exam-fields').querySelectorAll('input, textarea, select').forEach(input => { input.disabled = false; });
      state.editBase.openedReadonly = false;
    }
    get('exam-lock-status').textContent = checkingLock ? '正在检测写入权限，表单内容会保留。' : !writable ? '当前只读。可重新检测写入权限，或导出草稿。' : '';
  }
  const withPoint = (current, reason, deletedId = null) => current.data ? [model.point(current.data, reason, deletedId), ...current.history] : current.history;
  function ask(title, message, label, callback, cancelLabel = '取消') {
    get('confirm-cancel').textContent = cancelLabel;
    get('confirm-title').textContent = title;
    get('confirm-text').textContent = message;
    get('confirm-action').textContent = label;
    confirmDialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      confirmDialog.close();
      if (event.submitter?.value === 'confirm') callback();
      pwa.render();
    };
    confirmDialog.showModal();
    pwa.render();
  }
  function banner() {
    if (!data().exams.some(e => e.sample)) return data().exams.length ? '' : '<div class="banner"><div>如果刚移动了网站，请在旧位置导出 JSON，再到这里导入。</div><a class="button quiet" href="#settings">迁移与恢复</a></div>';
    const note = data().exams.some(e => !e.sample) ? '统计已切换到你的考试记录。' : '当前图表使用示例成绩。录入首场考试后会显示你的数据。';
    return `<div class="banner"><div><span class="info-mark" aria-hidden="true">i</span><span><strong>示例数据</strong><span class="banner-note">${note}</span></span></div><div class="actions"><a class="button quiet" href="#settings">迁移与恢复</a>${canEdit() ? action('clear-samples', '清除示例', 'quiet') : ''}</div></div>`;
  }
  function trend(exams, id, series, options = {}) {
    if (!series.some(s => s.values.some(value => value !== null))) return empty('暂无可绘制的数据。');
    const help = '点选图中成绩查看考试详情，也可从下方数据表打开。';
    state.plots.push(() => charts.line(get(id), exams.map(e => e.date), series, {
      ...options,
      onInspect: options.interactive ? index => { get(`${id}-info`).textContent = index === null ? help : `${exams[index].name} · ${exams[index].date} · ${fmt(series[0].values[index])}${options.unit ?? ' 分'}`; } : undefined,
      onSelect: options.interactive ? index => openDetail(exams[index]) : undefined
    }));
    const refs = (options.references ?? []).map((item, i) => dot(`${item.label} ${fmt(item.value)} 分`, i ? 'third' : 'second')).join('');
    return `${chartCanvas(id, series.map(s => s.name).join('、') + '趋势图')}<div class="legend">${series.map((s, i) => dot(s.name, i ? 'second' : '')).join('')}${refs}</div>${options.interactive ? `<p id="${id}-info" class="chart-info">${help}</p>` : ''}`;
  }
  function countdown(date) {
    if (!date) return '—';
    const days = insights.daysUntil(date);
    return days === 0 ? '今天' : days < 0 ? `已过 ${fmt(-days)} 天` : `${fmt(days)} 天`;
  }
  function dashboard() {
    const exams = model.active(data().exams);
    const latest = exams.at(-1);
    const goal = data().settings.goal;
    const current = latest ? model.total(latest) : null;
    const series = scoreSeries(exams, 'total');
    const history = series.values.filter(v => v !== null);
    const highest = history.length ? history.reduce((best, v) => Math.max(best, v)) : null;
    const previousIndex = series.values.slice(0, -1).findLastIndex(v => v !== null);
    const past = exams[previousIndex];
    const change = difference(series.values.at(-1), series.values[previousIndex]);
    const comparable = latest && model.standard(latest);
    const gap = comparable ? difference(goal, current) : null;
    const progress = comparable ? model.rate(current, goal) : null;
    const progressStyle = Math.min(progress ?? 0, 100);
    const goalText = latest && !comparable ? '本场满分或计分口径不同，目标进度留空。' : current == null ? '录入完整成绩后可查看进度。' : `${points(current)} · ${model.trust[latest.trust]}`;
    const { expectedDate, next } = data().plan;
    const hero = `<div class="overview-hero"><section class="card goal-hero v2-hero"><div><p class="goal-kicker">高考 · 长期目标</p><div class="goal-number">${fmt(goal)} <span>分</span></div><p class="goal-caption">${goalText}</p><a class="button quiet" href="#goals">管理目标</a></div><div class="goal-ring" style="--progress:${progressStyle}%" role="img" aria-label="目标进度 ${escape(attainment(progress))}"><div><strong>${escape(attainment(progress))}</strong><span>目标进度</span></div></div></section><section class="card schedule-card"><div><span>预计高考倒计时</span><strong id="gaokao-countdown">${countdown(expectedDate)}</strong><small>${expectedDate} · ${wire === null ? '示例日期，可修改' : '非官方确认'}</small></div><div><span>${next ? escape(next.name) : '下次考试'}</span><strong id="next-countdown">${countdown(next?.date)}</strong><small>${next ? `${next.date} · 目标 ${points(next.score)}` : '尚未设置日期和短期目标'}</small></div></section></div>`;
    const recent = past && change != null ? `较 ${escape(past.name)}${series.mixed ? ' · 百分点' : ''}` : '需要两场完整成绩';
    const summaries = `<div class="metrics">${summary('最新考试总分', fmt(current), latest ? `${sampleName(latest)} · 满分 ${fmt(model.maxTotal(latest))}` : '暂无考试')}${summary('距离目标', gap == null ? '—' : gap > 0 ? `${fmt(gap)} <small>分</small>` : '已达标', gap < 0 ? `超出目标 ${points(-gap)}` : `目标 ${points(goal)}`)}${summary(series.mixed ? '历史最高得分率' : '历史最高分', series.mixed ? percent(highest) : fmt(highest), `共 ${history.length} 场完整成绩`)}${summary('最近一次进步', delta(change), recent, tone(change))}</div>`;
    const referenceEligible = !series.mixed && series.values.some(v => v !== null) && exams.every(e => model.total(e) === null || model.standard(e));
    const references = referenceEligible ? [{ label: '长期目标', value: goal }, ...(next?.score != null ? [{ label: '短期目标', value: next.score }] : [])] : [];
    const totalChart = trend(exams, 'dashboard-plot', [{ name: series.mixed ? '总分得分率' : '总分', values: series.values }], { interactive: true, references, unit: series.mixed ? '%' : '' });
    const hasRadar = latest && subjects.some(s => model.score(latest, s) !== null);
    let radar = empty('录入各科成绩后查看雷达图。');
    if (hasRadar) {
      const actual = subjects.map(s => model.rate(model.score(latest, s), latest.subjects[s.id].max));
      const targets = subjects.map(s => model.rate(data().settings.subjectGoals[s.id], s.max));
      state.plots.push(() => charts.radar(get('radar'), subjects.map(s => s.label), actual, targets));
      radar = `${chartCanvas('radar', '最新考试六科得分率与目标得分率雷达图')}<div class="legend">${dot('最新得分率')}${dot('目标得分率', 'second')}</div>`;
    }
    const progressRows = subjects.map(s => ({ s, gap: latest && model.standardSubject(latest, s) ? difference(data().settings.subjectGoals[s.id], model.score(latest, s)) : null })).sort((a,b) => (b.gap ?? -Infinity) - (a.gap ?? -Infinity)).map(({ s, gap }) => {
      const currentScore = latest ? model.score(latest, s) : null;
      const target = data().settings.subjectGoals[s.id];
      const matched = !latest || model.standardSubject(latest, s);
      const val = matched ? model.rate(currentScore, target) : null;
      const note = matched ? `/ ${fmt(target)} 分${gap > 0 ? ` · 差 ${fmt(gap)}` : ''}` : `/ ${fmt(latest.subjects[s.id].max)} 分 · 口径不同`;
      return `<div class="subject-line"><div><span><i style="--subject:${s.color}"></i>${s.label}</span><strong>${fmt(currentScore)} <small>${note}</small></strong></div><div class="subject-track" style="--subject:${s.color}" role="progressbar" aria-label="${s.label}目标进度" ${val == null ? '' : `aria-valuenow="${Math.min(100, val)}" aria-valuetext="${escape(attainment(val))}"`}><i style="width:${Math.min(100, val ?? 0)}%"></i></div></div>`;
    }).join('');
    const chartDetails = history.length ? details('查看总分数据', table(['考试', '日期', '总分 / 满分', '得分率', '计分口径'], exams.map(e => [`${detailLink(e)}${sampleBadge(e)}`, e.date, `${fmt(model.total(e))} / ${fmt(model.maxTotal(e))}`, percent(model.rate(model.total(e), model.maxTotal(e))), model.scoring[e.scoring]]))) : '';
    const comparablePair = latest && past && !latest.sample && !past.sample && model.total(latest) !== null && model.scale(latest) === model.scale(past);
    const contribution = comparablePair ? `<div class="contribution-list">${subjects.map(s => ({s, v:difference(model.score(latest,s),model.score(past,s))})).sort((a,b)=>b.v-a.v).map(({s,v}) => `<div><span>${s.label}</span><strong class="${tone(v)}">${delta(v, ' 分')}</strong></div>`).join('')}</div>` : empty('需要最近两场完整、同口径的真实考试。');
    const earned = insights.growth(data()).earned.slice(0, 4);
    const badges = earned.length ? `<div class="achievement-list">${earned.map(item => `<div><strong>${escape(item.label)}</strong><span>${detailLink(item.exam)} · ${item.exam.date}</span></div>`).join('')}</div>` : empty('核实成绩后，符合条件的成就将在这里出现。');
    return `${heading('首页概览', insights.today())}${banner()}${hero}${summaries}<div class="dashboard-grid">${panel('总成绩趋势', series.mixed ? '各场满分或计分口径不同，按得分率比较。' : '按考试日期排列', totalChart + chartDetails)}${panel('六科成绩雷达', latest ? `${sampleName(latest)} · 目标按默认满分折算` : '', radar, 'radar-panel')}</div><div class="dashboard-grid">${panel('学科目标差距', '按差距从高到低排列，口径不同的科目留空。', `<div class="subject-grid">${progressRows}</div>`)}${panel('最新考试排名', latest ? sampleName(latest) : '', `<div class="rank-list"><div><span>班级排名</span><strong>${latest ? rankText(latest.classRank, latest.classSize) : '—'}</strong></div><div><span>年级排名</span><strong>${latest ? rankText(latest.gradeRank, latest.gradeSize) : '—'}</strong></div><div><span>年级前百分比</span><strong>${percent(insights.rankPercent(latest))}</strong></div></div>`)}</div><div class="dashboard-grid">${panel('学科进步贡献', comparablePair ? `${escape(past.name)} 至 ${escape(latest.name)}` : '', contribution)}${panel('最近解锁', '', badges + '<a class="button quiet" href="#archive">查看成长档案</a>')}</div>${panel('备份状态', '', `<p class="backup-status">${lastExport() ? `最近成功导出 ${dateTime(lastExport())}` : '尚未记录独立 JSON 导出'} · 手动备份 ${envelope.backup ? '已有' : '无'} · 自动恢复点 ${envelope.history.length} 份</p><a class="button quiet" href="#settings">管理备份</a>`)}`;
  }

  function examList() {
    const all = model.sorted(data().exams);
    const exams = ranged(all).reverse();
    const undo = canEdit() && envelope.history.find(point => point.deletedId && !all.some(e => e.id === point.deletedId));
    const pending = canEdit() && exams.some(e => e.trust === 'pending');
    const rows = exams.map(e => [
      `${pending && e.trust === 'pending' ? `<input type="checkbox" class="pending-exam" value="${escape(e.id)}" aria-label="选中 ${escape(e.name)}"> ` : ''}${detailLink(e)}${sampleBadge(e)}`,
      e.date, `<strong>${fmt(model.total(e))}</strong> <span class="muted">/ ${fmt(model.maxTotal(e))}</span>`, model.scoring[e.scoring], rankText(e.classRank, e.classSize), rankText(e.gradeRank, e.gradeSize),
      `<div class="row-actions"><button class="button small" type="button" data-action="edit" data-id="${escape(e.id)}">${canEdit() ? '编辑' : '查看'}</button>${canEdit() ? `<button class="button small danger-text" type="button" data-action="delete" data-id="${escape(e.id)}" aria-label="删除 ${escape(e.name)}">删除</button>` : ''}</div>`
    ]);
    const examTable = exams.length ? table(['考试名称', '考试日期', '总分 / 满分', '计分口径', '班级排名', '年级排名', '操作'], rows, 'exam-cards') : empty(all.length ? '此范围没有考试记录。' : '还没有考试记录。', canEdit() && !all.length ? action('add', '新增第一场考试', 'primary') : '');
    const undoBanner = undo ? `<div class="banner"><div>最近删除的考试仍可恢复。</div><button type="button" class="button quiet" data-action="undo" data-id="${escape(undo.id)}">撤销删除</button></div>` : '';
    const bulk = pending ? `<div class="bulk-actions"><label><input type="checkbox" id="select-pending"> 选中本页待核实</label>${action('verify', '批量核实')}</div>` : '';
    return `${heading('考试管理', '录入成绩、排名和每场考试的复盘。')}${banner()}${undoBanner}${filterBar(exams)}${panel('考试记录', `显示 ${exams.length} / ${all.length} 场`, bulk + examTable)}`;
  }

  const badRange = () => state.filter === 'custom' && state.from && state.to && state.from > state.to;
  function ranged(exams) {
    if (state.filter === 'all') return exams;
    if (state.filter === 'semester') return exams.filter(e => e.date >= insights.semesterStart() && e.date <= insights.today());
    if (state.filter !== 'custom') return exams.slice(-Number(state.filter));
    return badRange() ? [] : exams.filter(e => (!state.from || e.date >= state.from) && (!state.to || e.date <= state.to));
  }
  function filterBar(exams) {
    const ranges = [['all','全部'],['3','近 3 次'],['5','近 5 次'],['10','近 10 次'],['semester','本学期'],['custom','自定义日期']];
    const dates = state.filter === 'custom' ? `<label class="field compact"><span>开始日期</span><input type="date" id="filter-from" value="${escape(state.from)}"></label><label class="field compact"><span>结束日期</span><input type="date" id="filter-to" value="${escape(state.to)}"></label>` : '';
    return `<div class="card filter-bar"><label class="field compact"><span>考试范围</span><select id="quick-filter">${ranges.map(([key,label])=>`<option value="${key}"${state.filter===key?' selected':''}>${label}</option>`).join('')}</select></label>${dates}${action('reset-filter', '清除筛选', 'quiet')}<span class="filter-info" ${badRange() ? 'role="alert"' : ''}>${badRange() ? '开始日期须早于或等于结束日期。' : `当前范围共 ${exams.length} 场考试`}</span></div>`;
  }

  function analysis() {
    const filtered = ranged(model.active(data().exams));
    const selection = state.subject;
    const { values, mixed } = scoreSeries(filtered, selection);
    const formatScore = mixed ? percent : fmt;
    const recorded = values.filter(v => v !== null);
    const max = recorded.length ? recorded.reduce((best, value) => Math.max(best, value)) : null;
    const change = recorded.length > 1 ? difference(recorded.at(-1), recorded[0]) : null;
    const filter = filterBar(filtered);
    const stats = `<div class="metrics three">${summary(mixed ? '最高得分率' : '历史最高分', formatScore(max), labelFor(selection))}${summary(mixed ? '平均得分率' : '平均分', formatScore(model.average(recorded)), `${recorded.length} 场有效成绩`)}${summary('区间进步', delta(change), mixed ? '首末场得分率差（百分点）' : '首末场成绩差（分）', tone(change))}</div>`;
    const scorePlot = trend(filtered, 'scores-trend', [{ name: `${labelFor(selection)}${mixed ? '得分率' : ''}`, values }], { unit: mixed ? '%' : '', interactive: true });
    const series = [{ name: '班级排名', values: filtered.map(e => getRank(e, 'classRank', state.rank)) }, { name: '年级排名', values: filtered.map(e => getRank(e, 'gradeRank', state.rank)) }];
    const percentages = filtered.map(e => e.gradeSize == null ? null : model.rate(getRank(e, 'gradeRank', state.rank), e.gradeSize));
    const ranking = trend(filtered, 'rank-trend', series, { rank: true });
    const percentPlot = trend(filtered, 'percent-trend', [{ name: '年级排名百分比', values: percentages }], { rank: true, unit: '%' });
    const progressRows = subjects.map(s => {
      const subject = scoreSeries(filtered, s.id);
      const available = subject.values.filter(v => v !== null);
      const diff = available.length > 1 ? difference(available.at(-1), available[0]) : null;
      const show = subject.mixed ? percent : fmt;
      return [s.label, show(available[0]), show(available.at(-1)), `<span class="${tone(diff)}">${delta(diff, subject.mixed ? ' 个百分点' : ' 分')}</span>`];
    });
    const scoreRows = filtered.map(e => [`${detailLink(e)}${sampleBadge(e)}`, e.date, `${fmt(valueFor(e, selection))} / ${fmt(maxFor(e, selection))} · ${model.scoring[e.scoring]}`, percent(model.rate(valueFor(e, selection), maxFor(e, selection)))]);
    const rankRows = filtered.map((e, i) => [sampleName(e), e.date, rankText(series[0].values[i], e.classSize), rankText(series[1].values[i], e.gradeSize), percent(percentages[i])]);
    return `${heading('成绩分析', '查看分数和排名的变化，可按考试日期筛选。')}${banner()}${filter}<div class="section-control"><h2>分数分析</h2>${subjectSelect('analysis-subject', '分数科目', state.subject)}</div>${stats}${panel(`${labelFor(selection)}成绩趋势`, mixed ? '各场满分口径不同，按得分率比较。' : '分数采用各科计入总分的成绩。', scorePlot + (filtered.length ? details('查看成绩数据', table(['考试', '日期', '分数 / 满分', '得分率'], scoreRows)) : ''))}${panel('各科进步幅度', '比较首场与末场有效成绩。满分变化时使用得分率。', table(['科目', '首场成绩', '末场成绩', '变化'], progressRows, 'progress-table'))}<div class="section-control"><h2>排名分析</h2>${subjectSelect('rank-subject', '排名科目', state.rank)}</div><div class="dashboard-grid equal">${panel('排名变化趋势', '名次越靠前，曲线位置越高。', ranking)}${panel('年级排名百分比', '年级名次 ÷ 年级总人数 × 100%。', percentPlot)}</div>${filtered.length ? panel('排名数据', '', table(['考试', '日期', '班级排名', '年级排名', '年级前百分比'], rankRows)) : ''}`;
  }

  function compare() {
    const all = model.sorted(data().exams);
    if (all.length < 2) return `${heading('历史对比', '选择两场考试，查看分数和排名的变化。')}${banner()}${panel('选择考试', '', empty('至少需要两场考试记录。', action('add', '新增考试', 'primary')))}`;
    const preferred = model.active(all);
    const choices = preferred.length >= 2 ? preferred : all;
    const fallbackA = choices.at(-2), fallbackB = choices.at(-1);
    const a = all.find(e => e.id === state.older) ?? fallbackA;
    const b = all.find(e => e.id === state.newer) ?? fallbackB;
    const dropdown = (id, label, value) => `<label class="field"><span>${label}</span><select id="${id}">${[...all].reverse().map(e => `<option value="${escape(e.id)}"${value === e.id ? ' selected' : ''}>${escape(e.name)} · ${e.date}${e.sample ? ' · 示例' : ''}</option>`).join('')}</select></label>`;
    const controls = `<div class="card filter-bar comparison-filters">${dropdown('compare-a', '基准考试', a.id)}${dropdown('compare-b', '对比考试', b.id)}${action('swap', '交换考试')}</div>`;
    const intro = heading('历史对比', '选择基准考试和对比考试，查看变化。') + banner() + controls;
    if (a.id === b.id) return intro + panel('考试对比', '', empty('请选择两场不同的考试。'));
    const ids = ['total', ...subjects.map(s => s.id)];
    const rows = ids.map(id => {
      const av = valueFor(a, id), bv = valueFor(b, id), am = maxFor(a, id), bm = maxFor(b, id);
      return { id, av, bv, am, bm, ar: model.rate(av, am), br: model.rate(bv, bm), change: difference(bv, av) };
    });
    const bars = rows.some(r => r.ar != null || r.br != null) ? `<div class="legend compare-legend">${dot(sampleName(a))}${dot(sampleName(b), 'second')}</div><div class="comparison-bars">${rows.map(r => `<div class="bar-group"><strong>${labelFor(r.id)}</strong><div>${[r.ar, r.br].map((v, index) => `<div class="bar-row ${index ? 'second' : ''}"><div class="bar-track" aria-hidden="true"><i style="width:${v ?? 0}%"></i></div><span>${percent(v)}</span></div>`).join('')}</div></div>`).join('')}</div>` : empty('这两场考试还没有可比较的成绩。');
    const scoreRows = rows.map(r => {
      const diffRate = difference(r.br, r.ar);
      return [labelFor(r.id), `${fmt(r.av)} / ${fmt(r.am)} · ${percent(r.ar)}`, `${fmt(r.bv)} / ${fmt(r.bm)} · ${percent(r.br)}`, `<span class="${tone(r.change)}">${delta(r.change)}</span>`, `<span class="${tone(diffRate)}">${delta(diffRate)}</span>`];
    });
    const rankRows = ids.map(id => {
      const classA = getRank(a, 'classRank', id), classB = getRank(b, 'classRank', id);
      const gradeA = getRank(a, 'gradeRank', id), gradeB = getRank(b, 'gradeRank', id);
      const dc = difference(classA, classB), dg = difference(gradeA, gradeB);
      return [labelFor(id), rankText(classA, a.classSize), rankText(classB, b.classSize), `<span class="${tone(dc)}">${delta(dc)}</span>`, rankText(gradeA, a.gradeSize), rankText(gradeB, b.gradeSize), `<span class="${tone(dg)}">${delta(dg)}</span>`];
    });
    const basis = `基准 · ${model.scoring[a.scoring]}；对比 · ${model.scoring[b.scoring]}。${model.scale(a)!==model.scale(b) ? ' 两场满分或计分口径不同，分数差仅供查看。' : ''}`;
    return `${intro}${panel('得分率对比', '得分率按各场考试自己的满分计算。', `<p class="form-note">${basis}</p>` + bars)}${panel('分数明细', '分数与得分率变化均以对比考试减去基准考试。', table(['科目', '基准成绩', '对比成绩', '分数变化', '得分率变化（百分点）'], scoreRows))}${panel('排名明细', '正数表示名次上升。表格同时展示已填写的参考人数。', table(['科目', '基准班排', '对比班排', '上升名次', '基准级排', '对比级排', '上升名次'], rankRows, 'rank-cards'))}`;
  }

  const goalSnapshot = data => ({ goal: data.settings.goal, subjectGoals: data.settings.subjectGoals, plan: data.plan });
  const goalNumber = (name, label, value, max = model.standardTotal, required = true) => `<label class="field"><span>${label}</span><input name="${name}" type="number" inputmode="decimal" min="0.01" max="${max}" step="0.01" value="${value ?? ''}"${required ? ' required' : ''}></label>`;
  const goalDate = (name, label, value, required = true) => `<label class="field"><span>${label}</span><input name="${name}" type="date" value="${escape(value)}"${required ? ' required' : ''}></label>`;
  const goalName = (name, label, value, required = true) => `<label class="field"><span>${label}</span><input name="${name}" maxlength="100" value="${escape(value)}"${required ? ' required' : ''}></label>`;
  function stageRow(row = { id: model.id(), name: '', score: null, date: '' }) {
    return `<div class="plan-row stage-row" data-id="${escape(row.id)}">${goalName('stage-name','阶段名称',row.name)}${goalDate('stage-date','目标日期',row.date)}${goalNumber('stage-score','目标总分',row.score)}${action('remove-goal','移除','danger-text')}</div>`;
  }
  function milestoneRow(row = { id: model.id(), subject: subjects[0].id, score: null }) {
    return `<div class="plan-row milestone-row" data-id="${escape(row.id)}"><label class="field"><span>科目</span><select name="milestone-subject">${subjects.map(s => `<option value="${s.id}"${s.id === row.subject ? ' selected' : ''}>${s.label}</option>`).join('')}</select></label>${goalNumber('milestone-score','解锁分数',row.score,subjects.find(s=>s.id===row.subject).max)}${action('remove-goal','移除','danger-text')}</div>`;
  }
  function goals() {
    const { goal, subjectGoals, plan } = goalSnapshot(data());
    const next = plan.next;
    const subjectCards = subjects.map(s => {
      const target = subjectGoals[s.id];
      return `<div class="subject-plan"><div class="subject-plan-head">${goalNumber(`subject-${s.id}`,`${s.label}目标（分）`,target,Math.max(s.max,target))}<label class="slider-field"><span class="sr-only">${s.label}目标滑块</span><input type="range" data-subject="${s.id}" min="1" max="${s.max}" step="1" value="${Math.min(s.max, Math.round(target))}"></label></div><label class="field"><span>${s.label}策略</span><textarea name="strategy-${s.id}" maxlength="3000" rows="2">${escape(plan.strategies[s.id])}</textarea></label></div>`;
    }).join('');
    const long = `<div class="plan-grid">${goalNumber('long-goal','长期目标总分',goal,Math.max(model.standardTotal,goal))}${goalDate('expected','预计高考日期',plan.expectedDate)}</div><p class="form-note">高考日期是个人预计日期。六科默认满分合计 ${fmt(model.standardTotal)} 分。</p><div id="goal-sum" class="sum-banner" aria-live="polite"></div>`;
    const short = `<div class="plan-grid next-fields">${goalName('next-name','下次考试名称',next?.name,false)}${goalDate('next-date','考试日期',next?.date,false)}${goalNumber('next-score','短期目标总分',next?.score,model.standardTotal,false)}</div><p class="form-note">全部留空可清除下次考试。填写名称和日期后可添加短期目标。</p>`;
    return `${heading('目标管理','设置长期目标、下一场考试与阶段计划。')}<form id="plan-form"><fieldset class="plan-fieldset"${canEdit() ? '' : ' disabled'}>${panel('长期目标','',long)}${panel('六科目标与策略','滑块和数字输入同步。',`<div class="subject-plans">${subjectCards}</div>`)}${panel('下次考试','',short)}${panel('阶段性目标','每项记录名称、日期和目标分数。',`<div id="stage-list">${plan.stages.map(stageRow).join('')}</div>${action('add-stage','添加阶段目标')}`)}${panel('单科里程碑','已核实且符合默认计分口径的成绩可自动解锁。',`<div id="milestone-list">${plan.milestones.map(milestoneRow).join('')}</div>${action('add-milestone','添加单科里程碑')}`)}<div class="plan-save"><span id="plan-status" role="status"></span><button type="submit" class="button primary">保存目标与计划</button></div></fieldset></form>`;
  }
  function updateGoalSum() {
    const planForm = get('plan-form');
    if (!planForm) return;
    const values = subjects.map(subject => planForm.elements.namedItem(`subject-${subject.id}`).valueAsNumber);
    const valid = values.every(Number.isFinite);
    const sum = valid ? model.round(values.reduce((total, value) => total + value, 0)) : null;
    const goal = planForm.elements.namedItem('long-goal').valueAsNumber;
    get('goal-sum').textContent = `六科目标合计 ${points(sum)}${valid && Number.isFinite(goal) && sum !== goal ? ' · 与长期总分目标不一致，可分别保存。' : ''}`;
  }
  function readPlan(planForm) {
    const f = new FormData(planForm);
    const number = name => f.get(name) === '' ? null : Number(f.get(name));
    const readRows = (selector, fields) => [...planForm.querySelectorAll(selector)].map(row => {
      const entry = { id: row.dataset.id };
      for (const [key, name] of Object.entries(fields)) {
        const field = row.querySelector(`[name="${name}"]`);
        entry[key] = field.type === 'number' ? field.valueAsNumber : field.value;
      }
      return entry;
    });
    const nextValues = { name: f.get('next-name'), date: f.get('next-date'), score: number('next-score') };
    const next = nextValues.name.trim() || nextValues.date || nextValues.score !== null ? nextValues : null;
    const goal = number('long-goal');
    const subjectGoals = Object.fromEntries(subjects.map(s => [s.id, number(`subject-${s.id}`)]));
    checkGoalBounds(goal, subjectGoals, state.goalBase.values);
    const plan = model.cleanPlan({ expectedDate: f.get('expected'), next, stages: readRows('.stage-row', { name:'stage-name', date:'stage-date', score:'stage-score' }), strategies: Object.fromEntries(subjects.map(s=>[s.id,f.get(`strategy-${s.id}`)])), milestones: readRows('.milestone-row', { subject:'milestone-subject', score:'milestone-score' }) });
    return { goal, subjectGoals, plan };
  }
  function checkGoalBounds(goal, subjectGoals, old) {
    if (goal > model.standardTotal && goal !== old.goal) throw new Error(`长期目标应在 ${fmt(model.standardTotal)} 分以内。`);
    for (const s of subjects) if (subjectGoals[s.id] > s.max && subjectGoals[s.id] !== old.subjectGoals[s.id]) throw new Error(`${s.label}目标应在 ${s.max} 分以内。`);
  }
  function markPlanDirty() {
    state.goalDirty = true;
    get('plan-status').textContent = '有尚未保存的更改';
    get('plan-draft').hidden = false;
    updateGoalSum();
    pwa.render();
  }
  async function savePlan(planForm) {
    try {
      const next = readPlan(planForm), base = state.goalBase;
      const saved = await mutate(current => {
        if (current.generation !== base.generation || !same(goalSnapshot(current.data),base.values)) throw new Error('目标已在其他页面更新。请重新打开目标管理后再修改。');
        const settings = model.cleanSettings({ ...current.data.settings, goal: next.goal, subjectGoals: next.subjectGoals });
        return { ...current, data: { ...current.data, settings, plan: next.plan } };
      }, { changeData:true, message:'目标与计划已保存。' });
      if (saved) { state.goalDirty = false; render(); }
    } catch (error) { toast(error.message, true); }
  }

  function archive() {
    const growth = insights.growth(data());
    const examNote = exam => exam ? `${detailLink(exam)} · ${exam.date}` : '暂无符合条件的考试';
    const kpis = `<div class="metrics three">${summary('历史最高总分', fmt(growth.peak ? model.total(growth.peak) : null), examNote(growth.peak))}${summary('单次最大进步', delta(growth.improvement?.change, ' 分'), examNote(growth.improvement?.exam), 'positive')}${summary('最佳年级百分比', percent(insights.rankPercent(growth.bestRank)), examNote(growth.bestRank))}</div>`;
    const highs = table(['科目','历史最高','考试'], growth.subjectHighs.map(({subject, exam})=>[subject.label, points(exam ? model.score(exam, subject) : null), examNote(exam)]), 'highs-table');
    const badges = `<div class="achievement-list archive-badges">${growth.badges.map(b => `<div class="${b.exam?'earned':'locked'}"><strong>${b.exam ? '✓' : '○'} ${escape(b.label)}</strong><span>${b.exam ? `首次 · ${examNote(b.exam)}` : '尚未解锁'}</span></div>`).join('')}</div>`;
    const timeline = growth.verified.length ? `<ol class="timeline">${[...growth.verified].reverse().map(exam => {
      const unlocked = growth.badges.filter(b => b.exam?.id === exam.id).map(b => escape(b.label));
      return `<li><time datetime="${exam.date}">${exam.date}</time><div><strong>${detailLink(exam)}</strong><p>${fmt(model.total(exam))} / ${fmt(model.maxTotal(exam))} · ${model.scoring[exam.scoring]}${unlocked.length ? ` · 首次解锁 ${unlocked.join('、')}` : ''}</p></div></li>`;
    }).join('')}</ol>` : empty('核实第一场考试后，时间轴将记录你的成长。');
    return `${heading('成长档案','由已核实的真实考试自动生成。')}${kpis}<div class="dashboard-grid">${panel('成就徽章','高考口径按默认满分统计，理化生须有赋分。',badges)}${panel('各科历史最高','以按日期排序的首场最高值为准。',highs)}</div>${panel('成长时间轴','包含已核实考试。估分、待核实和示例不解锁成就。',timeline)}`;
  }

  function settings() {
    const { theme } = data().settings;
    const readonly = canEdit() ? '' : ' disabled';
    const capacity = model.limits.storageChars;
    const used = wire?.length ?? 0;
    const usage = `<p class="form-note">本站存储已用 ${fmt(used / 1024)} / ${fmt(capacity / 1024)} Ki 个 UTF-16 代码单元。浏览器实际可用空间可能更少。</p>`;
    const themes = `<fieldset class="themes"${readonly}><legend class="sr-only">主题</legend>${[['light', '浅色模式', '☀'], ['dark', '深色模式', '☾']].map(([key, label, icon]) => `<label><input type="radio" name="theme" value="${key}"${theme === key ? ' checked' : ''}><span><i aria-hidden="true">${icon}</i>${label}</span></label>`).join('')}</fieldset>`;
    const latest = envelope.backup ? `手动备份时间 ${dateTime(envelope.backup.at)}` : '暂无手动备份';
    const history = envelope.history.map(point => `<div class="setting-row"><div><strong>${escape(point.reason)}</strong><p>${dateTime(point.at)} · ${fmt(point.data.exams.length)} 场考试</p></div><div class="actions"><button type="button" class="button" data-action="restore-point" data-id="${escape(point.id)}"${canWrite() ? '' : ' disabled'}>预览恢复</button>${canEdit() && point.deletedId && !data().exams.some(e => e.id === point.deletedId) ? `<button type="button" class="button" data-action="undo" data-id="${escape(point.id)}">撤销删除</button>` : ''}</div></div>`).join('');
    const backups = `<div class="setting-row"><div><strong>独立 JSON 文件</strong><p>${lastExport() ? `最近成功导出 ${dateTime(lastExport())}` : '尚未记录成功导出时间'}</p><p>迁移时先在旧位置导出，再从新位置导入。</p></div><div class="actions"><button type="button" class="button" data-action="export"${envelope.data && !storageError ? '' : ' disabled'}>导出 JSON</button><button type="button" class="button" data-action="import"${canWrite() ? '' : ' disabled'}>导入 JSON</button></div><input id="import-file" type="file" accept=".json,application/json" hidden></div><div class="setting-row"><div><strong>手动本地备份</strong><p>${latest}</p></div><div class="actions"><button type="button" class="button" data-action="backup"${readonly}>创建本地备份</button><button type="button" class="button" data-action="restore"${envelope.backup && canWrite() ? '' : ' disabled'}>预览手动备份</button></div></div>${history || '<p class="form-note">暂无自动恢复点。</p>'}`;
    const originals = envelope.originals.map((original, index) => `<div class="setting-row"><div><strong>隔离原始数据 ${index + 1}</strong><p>${fmt(original.length / 1024)} Ki 个 UTF-16 代码单元（序列化前）</p></div><div class="actions"><button type="button" class="button" data-action="export-original" data-index="${index}">导出隔离原件</button><button type="button" class="button danger-text" data-action="delete-original" data-index="${index}"${canEdit() ? '' : ' disabled'}>删除隔离原件</button></div></div>`).join('');
    const recovery = `<div class="setting-row"><div><strong>原始存储</strong><p>遇到损坏时可以下载原始内容，再从可读部分恢复。</p></div><div class="actions">${wire !== null ? action('export-raw', '下载原始数据') : ''}${action('inspect-raw', '打开原始数据文件')}</div><input id="raw-file" type="file" accept=".json,application/json" hidden></div>${originals}${state.recoveryFile.map((entry, index) => `<div class="setting-row"><div><strong>${escape(entry.label)}</strong><p>${fmt(entry.data.exams.length)} 场考试 · 目标 ${fmt(entry.data.settings.goal)} 分</p></div><div class="actions"><button type="button" class="button" data-action="export-candidate" data-index="${index}">导出可读数据</button><button type="button" class="button" data-action="use-raw" data-index="${index}"${canWrite() ? '' : ' disabled'}>预览恢复</button></div></div>`).join('')}`;
    const whole = state.recoveryBundle ? `<div class="setting-row"><div><strong>完整迁移</strong><p>${fmt(state.recoveryBundle.history.length)} 份有效自动恢复点 · ${state.recoveryBundle.backup ? '含手动备份' : '无手动备份'}</p></div><button class="button" type="button" data-action="migrate-raw"${canWrite() ? '' : ' disabled'}>预览完整迁移</button></div>` : '';
    const appPanel = `<div class="setting-row"><div><strong id="pwa-mode"></strong><p id="pwa-status" role="status"></p><p id="pwa-guide"></p><p>本地文件、HTTPS、Safari 标签页和主屏幕 App 可能分别存储数据。换入口时请先导出，再从最终使用的入口导入。</p><p id="pwa-persistence" role="status"></p></div><div class="actions"><button class="button" type="button" id="pwa-install" hidden>安装应用</button><button class="button" type="button" id="pwa-retain" hidden>申请持久存储</button><button class="button" type="button" id="pwa-repair" hidden>修复程序缓存</button></div></div>`;
    return `${heading('设置中心', `管理外观、本地数据和备份 · ${document.querySelector('.version').textContent}`)}${banner()}<div class="dashboard-grid settings-grid">${panel('学习目标', '在目标管理编辑和保存目标。', '<a class="button quiet" href="#goals">打开目标管理</a>')}${panel('外观主题', '', themes)}</div><section class="card panel" id="sync-panel" tabindex="-1" aria-label="云端同步"><h2>云端同步</h2><p>同步组件未加载，仍可使用本机功能。</p></section>${panel('数据导入与备份', '自动恢复点最多三份。达到数量或容量上限时，成功写入后会提示移出的最早恢复点。', usage + backups)}${panel('损坏数据恢复', '手动备份和隔离原件不会因容量整理被删除。删除隔离原件前请独立导出。', whole + recovery)}${panel('安装与离线', '', appPanel + '<p class="form-note"><a class="text-button" href="./repair.html">打开独立程序修复页</a>。请勿清除网站数据来修复程序缓存。</p>')}`;
  }

  const renderers = { dashboard, exams: examList, analysis, compare, goals, archive, settings };
  function render() {
    const next = location.hash.slice(1);
    const page = Object.hasOwn(pages, next) ? next : 'dashboard';
    const changedPage = state.page && state.page !== page;
    state.page = page;
    state.cleanups.forEach(clean => clean());
    state.plots = [];
    const isDark = data().settings.theme === 'dark';
    document.documentElement.dataset.theme = data().settings.theme;
    document.querySelector('meta[name="theme-color"]').content = isDark ? '#14171c' : '#ffffff';
    document.title = `${pages[page]} · Project 650`;
    get('breadcrumb').textContent = pages[page];
    const theme = get('theme-toggle');
    const themeLabel = isDark ? '切换到浅色模式' : '切换到深色模式';
    theme.textContent = isDark ? '☀' : '☾';
    theme.title = themeLabel;
    theme.setAttribute('aria-label', themeLabel);
    theme.disabled = !canEdit();
    get('quick-add').disabled = !canEdit();
    document.querySelectorAll('a[data-page]').forEach(link => {
      if (link.dataset.page === page) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    moreToggle.classList.toggle('is-current', !!moreMenu.querySelector('[aria-current="page"]'));
    const messages = [storageError, ...envelope.issues].filter(Boolean);
    if (envelope.unsupported) messages.push('当前存储使用了不支持的数据版本。本页只读，请用支持该版本的网站打开。');
    else if (!envelope.data && !storageError) messages.push('当前数据暂不可用。可从可读的备份或原始文件恢复。');
    showLockState();
    const warning = messages.length ? `<div class="banner error-banner" role="alert"><div>${escape(messages.join(' '))}</div><a class="button quiet" href="#settings">迁移与恢复</a></div>` : '';
    const exportedThrough = [sessionExportedThrough, envelope.exportedThrough].filter(Boolean).sort().at(-1);
    get('sidebar-backup').textContent = !exportedThrough || (envelope.lastChangeAt && envelope.lastChangeAt > exportedThrough) ? '建议导出备份' : '最近成功导出';
    get('sidebar-backup-time').textContent = lastExport() ? dateTime(lastExport()) : '尚无导出记录';
    const reminder = envelope.data && envelope.lastChangeAt && (!exportedThrough || envelope.lastChangeAt > exportedThrough) ? `<div class="banner"><div>成绩或设置已有更新。可导出独立 JSON 备份。</div><a class="button quiet" href="#settings">备份设置</a></div>` : '';
    if (!changedPage && page === 'goals' && state.goalDirty && get('plan-form')) {
      get('plan-form').querySelector('.plan-fieldset').disabled = !canEdit();
      pwa.render();
      return;
    }
    main.innerHTML = warning + reminder + renderers[page]();
    if (page === 'settings') sync?.mount();
    if (page === 'goals') get('plan-form').insertAdjacentHTML('afterend', '<button id="plan-draft" class="button" type="button" data-action="draft-plan" hidden>导出计划草稿</button>');
    state.cleanups = state.plots.map(draw => draw());
    if (page === 'goals') { state.goalBase = { generation: envelope.generation, values: goalSnapshot(data()) }; updateGoalSum(); }
    pwa.render();
    if (changedPage) {
      window.scrollTo(0, 0);
      main.focus({ preventScroll: true });
    }
  }

  function numericField(name, label, value, { min = 0, max = 10000, step = '0.01', required = false } = {}) {
    return `<label class="field"><span>${label}</span><input type="number" inputmode="${step === 1 ? 'numeric' : 'decimal'}" enterkeyhint="next" name="${name}" value="${value ?? ''}" min="${min}" max="${max}" step="${step}"${required ? ' required' : ''} placeholder="留空"></label>`;
  }
  // Keep this breakpoint in sync with the compact form rules in styles.css.
  const mobileLayout = matchMedia('(max-width: 800px), (max-width: 950px) and (max-height: 550px), (pointer: coarse) and (max-width: 1024px)');
  function showRanks(open) {
    get('score-list').classList.toggle('with-ranks', open);
    get('toggle-ranks').setAttribute('aria-expanded', String(open));
    previewTotal();
  }
  function customMax() {
    return subjects.some(s => {
      const field = form.elements[s.id + '-max'];
      return field.validity.badInput || (field.value !== '' && Number(field.value) !== s.max);
    });
  }
  function showMax(open) {
    get('score-list').classList.toggle('with-max', open);
    get('toggle-max').setAttribute('aria-expanded', String(open));
    previewTotal();
  }
  // All fields remain in the same form, including collapsed ranks and draft values.
  const invalidMessage = get('exam-invalid');
  function clearInvalid() {
    const field = form.querySelector('[aria-describedby="exam-invalid"]');
    field?.removeAttribute('aria-invalid');
    field?.removeAttribute('aria-describedby');
    invalidMessage.textContent = '';
  }
  form.addEventListener('invalid', event => {
    const field = event.target;
    if (mobileLayout.matches) {
      // Keep constraint validation, suppress the second WebKit scroll and floating bubble.
      event.preventDefault();
      if (field !== form.querySelector('input:invalid, select:invalid, textarea:invalid')) return;
    }
    if (field.closest('.subject-ranks')) showRanks(true);
    if (field.name.endsWith('-max')) showMax(true);
    if (!mobileLayout.matches) return;
    clearInvalid();
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'exam-invalid');
    const caption = field.closest('label')?.querySelector('span')?.textContent || '';
    const subject = field.closest('fieldset')?.querySelector('legend')?.textContent || '';
    invalidMessage.textContent = field.name === 'name' ? '请填写考试名称。' :
      field.name === 'date' ? '请填写有效的考试日期。' : subject + caption + ' · ' + field.validationMessage;
    if (field.name === 'name') form.querySelector('.exam-scroll').scrollTop = 0;
    pwa.focusEntry(field);
  }, true);
  function checkCorrection() {
    const field = form.querySelector('[aria-invalid="true"]');
    if (field?.validity.valid) clearInvalid();
  }
  form.addEventListener('input', checkCorrection);
  form.addEventListener('change', checkCorrection);
  let lastEntry = null;
  let composing = false;
  const entryTools = get('entry-tools');
  function entrySequence(input) {
    const rawOnly = form.elements.scoring.value === 'raw';
    const fields = [...get('exam-fields').querySelectorAll('input, textarea')].filter(field =>
      field.offsetWidth && !field.disabled && field.type !== 'date' && (field === input ||
        (!field.name.endsWith('-max') && !(rawOnly && field.name.endsWith('-assigned')))));
    return { fields, index: fields.indexOf(input) };
  }
  function rememberEntry(field) {
    if (!field?.matches('input[type=number], input[type=text], textarea') || !get('exam-fields').contains(field)) return;
    lastEntry = field;
  }
  function stepInput(direction) {
    if (composing || !examDialog.open) return;
    rememberEntry(document.activeElement);
    if (!lastEntry?.isConnected) return;
    const { fields, index } = entrySequence(lastEntry);
    if (index < 0) return;
    const next = fields[index + direction];
    if (next) pwa.focusEntry(next);
    else if (direction > 0) lastEntry.blur();
  }
  form.addEventListener('compositionstart', () => { composing = true; });
  form.addEventListener('compositionend', () => { composing = false; });
  form.addEventListener('focusout', event => {
    rememberEntry(event.target);
    composing = false;
  });
  form.addEventListener('focusin', event => {
    const input = event.target;
    rememberEntry(input);
    if (input !== lastEntry) return;
    if (input.closest('.subject-ranks') && !get('score-list').classList.contains('with-ranks')) showRanks(true);
    if (input.name.endsWith('-max')) showMax(true);
    const { index, fields } = entrySequence(input);
    get('entry-prev').disabled = index <= 0;
    get('entry-next').disabled = index < 0 || index === fields.length - 1;
    const subject = input.closest('fieldset')?.querySelector('legend').textContent || '';
    const caption = input.closest('label')?.querySelector('span')?.textContent || '';
    get('entry-label').textContent = subject + caption.split('（')[0];
  });
  form.addEventListener('keydown', event => {
    if (event.isComposing || composing || event.keyCode === 229 || !mobileLayout.matches) return;
    if (event.key !== 'Enter' || !event.target.matches('input[type=text], input[type=number]')) return;
    event.preventDefault();
    stepInput(1);
  });
  // Only click performs an action. Pointer/touch events preserve the editor across iOS focus changes.
  function keepEntry(event) {
    if (!event.target.closest('button:enabled')) return;
    rememberEntry(document.activeElement);
    if (event.cancelable && event.type !== 'touchstart') event.preventDefault();
  }
  if (window.PointerEvent) entryTools.addEventListener('pointerdown', keepEntry);
  else {
    entryTools.addEventListener('touchstart', keepEntry, { passive: true });
    entryTools.addEventListener('mousedown', keepEntry);
  }
  get('entry-prev').addEventListener('click', () => stepInput(-1));
  get('entry-next').addEventListener('click', () => stepInput(1));
  get('entry-done').addEventListener('click', () => {
    if (!composing) form.focus({ preventScroll: true });
  });
  function openExam(item = model.blankExam(), existing = false) {
    if (examDialog.open || (!existing && !canEdit())) return;
    lastEntry = null;
    composing = false;
    state.editing = item;
    state.editBase = { existing, generation: envelope.generation, version: recordVersion(envelope, item.id), openedReadonly: !canEdit() };
    get('exam-dialog-title').textContent = existing ? (canEdit() ? '编辑考试' : '查看考试') : '新增考试';
    const ranks = (prefix, values) => numericField(`${prefix}classRank`, '班级排名', values.classRank, { min: 1, max: 1000000, step: 1 }) + numericField(`${prefix}gradeRank`, '年级排名', values.gradeRank, { min: 1, max: 1000000, step: 1 });
    const rows = subjects.map(s => {
      const row = item.subjects[s.id];
      return `<fieldset class="subject-entry"><legend>${s.label}</legend><div class="form-grid subject-fields"><span class="subject-name" aria-hidden="true">${s.label}</span>${numericField(`${s.id}-max`, '满分', row.max, { min: 0.01 })}${numericField(`${s.id}-raw`, s.graded ? '裸分' : '成绩', row.raw)}${s.graded ? numericField(`${s.id}-assigned`, '赋分', row.assigned) : ''}<div class="subject-ranks">${ranks(`${s.id}-`, row)}</div></div></fieldset>`;
    });
    get('exam-fields').innerHTML = `${item.sample ? '<div class="banner">你正在编辑示例记录。录入自己的成绩请使用「新增考试」。</div>' : ''}<div class="form-grid basic-fields"><label class="field"><span>考试名称</span><input name="name" enterkeyhint="next" type="text" maxlength="100" required value="${escape(item.name)}" placeholder="例如：期中考试" ${mobileLayout.matches ? '' : 'autofocus'}></label><label class="field"><span>考试日期</span><input name="date" type="date" required value="${item.date}"></label></div><div class="scores-head"><h3>科目成绩<span class="desktop-rank-label">与排名</span></h3><button type="button" id="toggle-max" aria-expanded="false" aria-controls="score-list" class="button quiet">满分</button><button type="button" id="toggle-ranks" aria-expanded="false" aria-controls="score-list" class="button quiet">展开排名</button></div><p class="form-note" id="scoring-note"></p><div class="subject-entries" id="score-list"><div class="score-labels" aria-hidden="true"><span>科目</span><span>满分</span><span>成绩 / 裸分</span><span>赋分</span></div>${rows.join('')}</div><h3>总分排名与人数</h3><div class="form-grid total-fields">${ranks('', item)}${numericField('classSize', '班级人数', item.classSize, { min: 1, max: 1000000, step: 1 })}${numericField('gradeSize', '年级人数', item.gradeSize, { min: 1, max: 1000000, step: 1 })}</div><label class="field reflection"><span>考试总结与反思</span><textarea name="notes" maxlength="10000" rows="4" placeholder="记录做得好的地方，以及下次想改进的一件事。">${escape(item.notes)}</textarea></label><p id="form-error" class="form-error" role="alert" tabindex="-1"></p>`;
    const select = (name,label,current,values) => `<label class="field"><span>${label}</span><select name="${name}">${Object.entries(values).map(([key,label])=>`<option value="${key}"${key===current?' selected':''}>${label}</option>`).join('')}</select></label>`;
    const confidence = item.sample ? { sample: model.trust.sample } : Object.fromEntries(Object.entries(model.trust).filter(([key])=>key!=='sample'));
    get('exam-fields').querySelector('.basic-fields').insertAdjacentHTML('afterend', `<div class="form-grid basic-fields record-settings">${select('trust','成绩可信度',item.trust,confidence)}${select('scoring','计分口径',item.scoring,model.scoring)}</div>`);
    get('toggle-max').addEventListener('click', () => showMax(!get('score-list').classList.contains('with-max')));
    get('toggle-ranks').addEventListener('click', () => showRanks(!get('score-list').classList.contains('with-ranks')));
    clearInvalid();
    if (mobileLayout.matches) form.elements.namedItem('name').pattern = '.*\\S.*';
    showMax(customMax());
    if (!canEdit()) get('exam-fields').querySelectorAll('input, textarea, select').forEach(input => { input.disabled = true; });
    get('exam-save').disabled = !canEdit();
    state.editBase.snapshot = examSnapshot();
    get('exam-dialog-title').autofocus = mobileLayout.matches;
    examDialog.showModal();
    showLockState();
    pwa.render();
    get('exam-fields').scrollTop = 0;
    form.querySelector('.exam-scroll').scrollTop = 0;
  }
  function readExam() {
    const fields = form.elements;
    const field = key => fields.namedItem(key).value;
    const numeric = key => field(key) === '' ? null : Number(field(key));
    const rankings = prefix => ({ classRank: numeric(`${prefix}classRank`), gradeRank: numeric(`${prefix}gradeRank`) });
    return { ...state.editing, name: field('name'), date: field('date'), trust: field('trust'), scoring: field('scoring'), ...rankings(''), classSize: numeric('classSize'), gradeSize: numeric('gradeSize'), notes: field('notes'), subjects: Object.fromEntries(subjects.map(s => [s.id, { max: numeric(`${s.id}-max`) ?? s.max, raw: numeric(`${s.id}-raw`), assigned: s.graded ? numeric(`${s.id}-assigned`) : null, ...rankings(`${s.id}-`) }])) };
  }
  function previewTotal() {
    const exam = readExam();
    const scores = get('score-list');
    const rawOnly = exam.scoring === 'raw';
    if (scores.classList.contains('raw-only') !== rawOnly) {
      scores.classList.toggle('raw-only', rawOnly);
      scores.querySelector('.score-labels span:last-child').textContent = rawOnly ? '赋分 · 不计' : '赋分';
      scores.querySelectorAll('input[name$="-assigned"]').forEach(field => {
        field.closest('label').querySelector('span').textContent = rawOnly ? '赋分（不计入总分）' : '赋分';
      });
    }
    get('toggle-max').textContent = get('score-list').classList.contains('with-max') ? '收起满分' : customMax() ? '自定满分' : '调整满分';
    // Reuse native range validation so a hidden rank above the entered class size is also revealed.
    for (const group of ['class', 'grade']) {
      const limit = exam[group + 'Size'];
      const maximum = Number.isInteger(limit) && limit > 0 ? Math.min(1000000, limit) : 1000000;
      for (const field of form.querySelectorAll('[name$="' + group + 'Rank"]')) field.max = maximum;
    }
    const ranked = subjects.filter(s => exam.subjects[s.id].classRank != null || exam.subjects[s.id].gradeRank != null).length;
    const toggle = get('toggle-ranks');
    toggle.textContent = toggle.getAttribute('aria-expanded') === 'true' ? '收起排名' : ranked ? `展开排名 · ${ranked} 科` : '展开排名';
    get('scoring-note').textContent = (exam.scoring === 'raw' ? '仅计裸分。' : '理化生优先计赋分，未填则计裸分。') + '满分留空用默认值。';
    const total = model.total(exam);
    const max = model.maxTotal(exam);
    const incomplete = total === null || [...scores.querySelectorAll('input[name$="-raw"],input[name$="-assigned"],input[name$="-max"]')].some(el =>
      el.validity.badInput && !(exam.scoring === 'raw' && el.name.endsWith('-assigned')));
    get('exam-preview').textContent = incomplete ? '总分未完整' : `当前总分 ${fmt(total)} / ${fmt(max)}`;
    const summary = incomplete ? '总分未完整' : `总分 ${fmt(total)}`;
    for (const node of [get('entry-total'), get('phone-total')]) {
      if (node.textContent !== summary) node.textContent = summary;
    }
  }
  function openDetail(exam) {
    if (!exam) return;
    get('detail-title').textContent = exam.name;
    get('detail-sub').textContent = `${exam.date} · ${model.trust[exam.trust]} · ${model.scoring[exam.scoring]}`;
    const rows = subjects.map(s => {
      const value = exam.subjects[s.id];
      return [s.label, `${fmt(model.score(exam,s))} / ${fmt(value.max)}`, fmt(value.raw), s.graded ? fmt(value.assigned) : null, rankText(value.classRank,exam.classSize), rankText(value.gradeRank,exam.gradeSize)];
    });
    get('detail-content').innerHTML = `<div class="detail-metrics">${summary('总分 / 满分',`${fmt(model.total(exam))} / ${fmt(model.maxTotal(exam))}`)}${summary('班级排名',rankText(exam.classRank,exam.classSize))}${summary('年级排名',rankText(exam.gradeRank,exam.gradeSize),`年级前 ${percent(insights.rankPercent(exam))}`)}</div>${panel('科目成绩','',table(['科目','计入 / 满分','原始分','赋分','班排','级排'],rows,'detail-cards'))}${panel('复盘备注','',`<p class="reflection-text">${exam.notes ? escape(exam.notes) : '暂无备注'}</p>`)}`;
    get('detail-actions').innerHTML = canEdit() ? `<button class="button primary" type="button" data-action="edit" data-id="${escape(exam.id)}">编辑考试</button>` : '';
    if (!drawer.open) drawer.showModal();
    get('detail-content').scrollTop = 0;
  }
  function batchVerify() {
    const selected = new Set([...main.querySelectorAll('.pending-exam:checked')].map(input=>input.value));
    if (!selected.size) { toast('请选择已核实过的待核实考试。', true); return; }
    const expected = wire;
    ask('批量核实成绩', `将 ${selected.size} 场选中的待核实考试标记为已核实。确认后，符合条件的成绩会计入成长档案。`, '核实选中考试', () => mutate(current => {
      const exams = current.data.exams.map(exam => selected.has(exam.id) && exam.trust==='pending' && !exam.sample ? {...exam, trust:'verified'} : exam);
      const recordVersions = { ...current.recordVersions, ...Object.fromEntries([...selected].map(id=>[id,model.id()])) };
      return { ...current, data:{...current.data,exams}, recordVersions, history:withPoint(current,'批量核实前') };
    }, { expected, changeData:true, message:'已核实选中考试。' }));
  }
  function download(contents, fileName) {
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = fileName; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  let fileExport;
  let fileActionInProgress = false;
  async function shareFile() {
    const payload = fileExport;
    if (!payload?.file || fileActionInProgress) return;
    fileActionInProgress = true;
    try {
      await navigator.share({ files: [payload.file] });
      if (fileExport !== payload) return;
      get('file-message').textContent = '请在「文件」或你选择的位置确认保存结果。';
      get('file-saved').hidden = !payload.saved;
    } catch (error) {
      if (fileExport === payload) get('file-message').textContent = error.name === 'AbortError' ? '已取消分享。可选择下载或复制。' : '系统分享未完成。可选择下载或复制。';
    } finally { fileActionInProgress = false; }
  }

  function offerFile(contents, filename, saved, preferShare = pwa.appleMobile) {
    let file;
    if (navigator.share && navigator.canShare && typeof File === 'function') {
      const candidate = new File([contents], filename, { type: 'application/json' });
      try { if (navigator.canShare({ files: [candidate] })) file = candidate; } catch { /* Download and copy are still available. */ }
    }
    fileExport = { contents, filename, saved, file };
    get('file-message').textContent = filename.includes('草稿') ? '草稿用于取回未保存的表单，不能作为成绩备份导入。请保存在私密位置。' : '请将文件保存在只有你能访问的位置。';
    get('file-text').hidden = true;
    get('file-text').value = '';
    get('file-share').hidden = !file;
    get('file-saved').hidden = true;
    if (!fileDialog.open) fileDialog.showModal();
    pwa.render();
    if (file && preferShare) void shareFile();
  }

  function exportDraft(source, kind) {
    if (!source) return;
    const fields = Array.from(source.elements).filter(field => field.name && field.matches('input, select, textarea'));
    const draft = { type: 'Project650-Draft', kind, createdAt: model.now(), fields: fields.map(field => [field.name, field.value]) };
    offerFile(JSON.stringify(draft, null, 2), 'Project650-编辑草稿.json');
  }

  async function restoreExamDraft(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const originalForm = state.editBase;
    try {
      if (file.size > 128 * 1024) throw new Error('考试草稿不能超过 128 KiB。');
      const draft = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (!examDialog.open || state.editBase !== originalForm) return;
      if (draft?.type !== 'Project650-Draft' || draft.kind !== 'exam' || !Array.isArray(draft.fields) || !draft.fields.length) throw new Error('请选择 Project 650 导出的考试草稿。');
      const entries = new Map();
      for (const field of draft.fields) {
        if (!Array.isArray(field) || field.length !== 2) throw new Error('草稿字段格式无效。');
        const [name, value] = field;
        const input = typeof name === 'string' ? form.elements.namedItem(name) : null;
        if (!input?.matches?.('input[name], select[name], textarea[name]') || input.type === 'file' || typeof value !== 'string' || entries.has(input) || value.length > (input.maxLength >= 0 ? input.maxLength : 100)) throw new Error('草稿含无效或重复的表单字段。');
        if (input instanceof HTMLSelectElement && !Array.from(input.options).some(option => option.value === value)) throw new Error('草稿的选项与当前考试类型不符。');
        if (input.type === 'date' && value && !model.validDate(value)) throw new Error('草稿日期无效。');
        if (input.type === 'number' && value && !Number.isFinite(Number(value))) throw new Error('草稿数字无效。');
        entries.set(input, value);
      }
      ask('载入考试草稿', '草稿将填入当前表单，替换其中对应的输入。成绩只有在通过校验并点击「保存考试」后才会写入。', '载入草稿', () => {
        if (!examDialog.open || state.editBase !== originalForm) return;
        for (const [input, value] of entries) input.value = value;
        clearInvalid();
        showMax(customMax());
        showRanks(false);
        get('form-error').textContent = '';
        get('exam-lock-status').textContent = '草稿已载入，尚未保存。';
      });
    } catch (error) {
      if (examDialog.open && state.editBase === originalForm) get('form-error').textContent = error.message;
    }
  }

  get('file-share').addEventListener('click', shareFile);
  get('file-download').addEventListener('click', () => {
    if (!fileExport) return;
    download(fileExport.contents, fileExport.filename);
    get('file-message').textContent = '请在下载列表或「文件」里确认文件已保存。';
    get('file-saved').hidden = !fileExport.saved;
  });
  get('file-copy').addEventListener('click', async () => {
    const payload = fileExport;
    if (!payload) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(payload.contents);
      if (fileExport === payload) get('file-message').textContent = '已复制 JSON。请粘贴并保存为文件，核对文件存在后再确认。';
    } catch {
      if (fileExport !== payload) return;
      const output = get('file-text');
      output.value = payload.contents;
      output.hidden = false;
      output.focus();
      output.select();
      get('file-message').textContent = '请手动复制下方内容，粘贴并保存为文件，核对文件存在后再确认。';
    }
    if (fileExport === payload) get('file-saved').hidden = !payload.saved;
  });
  get('file-saved').addEventListener('click', () => {
    const payload = fileExport;
    if (get('file-saved').hidden || !payload?.saved) return;
    fileDialog.close();
    void payload.saved();
  });
  fileDialog.addEventListener('close', () => {
    if (fileDialog.open) return;
    fileExport = null;
    get('file-text').value = '';
    get('file-text').hidden = true;
    pwa.render();
  });
  const recordVersion = (current, id) => Object.hasOwn(current.recordVersions, id) ? current.recordVersions[id] : null;
  function ensureCurrent(current, base, version, generation) {
    if (generation !== current.generation) throw new Error('当前数据已被替换。请关闭表单，再打开最新记录。');
    const live = current.data.exams.find(e => e.id === base.id);
    if (!live) throw new Error('这条考试已在另一个页面删除。旧表单无法重新保存。');
    if (recordVersion(current, base.id) !== version || !same(live, base)) throw new Error('这条考试已在另一个页面修改。请重新打开最新记录。');
  }
  async function finishExport(started) {
    const at = model.now();
    sessionExportAt = at;
    sessionExportedThrough = [sessionExportedThrough, started].filter(Boolean).sort().at(-1);
    if (!canEdit() || envelope.issues.length) { render(); toast('文件已保存。为保护当前存储，此次时间仅在本页显示。'); return; }
    const saved = await mutate(current => ({ ...current, lastExportAt: [current.lastExportAt, at].filter(Boolean).sort().at(-1), exportedThrough: [current.exportedThrough, started].filter(Boolean).sort().at(-1) }), { message: 'JSON 备份已保存。' });
    if (!saved) toast('JSON 文件已保存，但浏览器未能记录导出时间。', true);
  }
  async function exportData() {
    refresh();
    if (!envelope.data || storageError) { render(); toast('当前成绩不可读。请在损坏数据恢复区下载原始数据。', true); return; }
    const started = model.now();
    const date = model.blankExam().date;
    const filename = `Project650-${date}.json`;
    const text = JSON.stringify(envelope.data, null, 2);
    if (!pwa.appleMobile && typeof window.showSaveFilePicker === 'function') {
      let handle;
      try {
        handle = await window.showSaveFilePicker({ suggestedName: filename, types: [{ description: 'Project 650 JSON', accept: { 'application/json': ['.json'] } }] });
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (error.name !== 'SecurityError' && error.name !== 'NotSupportedError' && error.name !== 'TypeError') { toast('无法打开保存窗口。', true); return; }
      }
      if (handle) {
        let file;
        try { file = await handle.createWritable(); await file.write(text); await file.close(); }
        catch { if (file) await file.abort().catch(() => {}); toast('保存 JSON 文件失败。', true); return; }
        await finishExport(started);
        return;
      }
    }
    offerFile(text, filename, () => finishExport(started));
  }
  function describe(data) {
    if (!data) return '无法校验，原始存储将保留';
    const ordered = model.sorted(data.exams);
    const dates = ordered.length ? `，${ordered[0].date} 至 ${ordered.at(-1).date}` : '';
    const samples = data.exams.filter(e => e.sample).length;
    return `${fmt(ordered.length)} 场（其中示例 ${fmt(samples)} 场）${dates}，总分目标 ${fmt(data.settings.goal)} 分，${data.settings.theme === 'dark' ? '深色' : '浅色'}模式，${data.plan.stages.length} 项阶段目标、${data.plan.milestones.length} 项单科里程碑`;
  }
  function replacePreview(incoming, title, reason, label = '确认替换') {
    if (!canWrite()) return;
    const expected = wire;
    const before = envelope.data;
    const nextIds = new Set(incoming.exams.map(exam => exam.id));
    const removed = before?.exams.filter(exam => !nextIds.has(exam.id)).length ?? 0;
    const replaced = before?.exams.length - removed;
    const goals = subjects.filter(s => before?.settings.subjectGoals[s.id] !== incoming.settings.subjectGoals[s.id]);
    const subjectChanges = goals.map(s => `${s.label} ${fmt(before?.settings.subjectGoals[s.id])} → ${fmt(incoming.settings.subjectGoals[s.id])}`).join('、');
    const impact = before ? `将移除 ${removed} 场，按编号替换 ${replaced} 场，新增 ${incoming.exams.length - replaced} 场，并保存替换前的自动恢复点。` : '当前数据不可用。成功恢复时会保存原始存储副本。';
    ask(title, [`当前：${describe(before)}`, `替换后：${describe(incoming)}`, impact, subjectChanges ? `分科目标变化：${subjectChanges}` : ''].filter(Boolean).join('\n'), label, () => mutate(current => ({ ...current, data: incoming, history: withPoint(current, reason), generation: model.id(), recordVersions: {} }), { recovery: true, expected, changeData: true, message: '数据已替换。同步已暂停，请核对两端后再开启。' }));
  }
  function readRecovery(text) {
    const parsed = JSON.parse(text);
    if (parsed?.version !== undefined) return { options: [{ label: 'JSON 文件', data: model.cleanData(parsed) }], bundle: null };
    const recovery = model.unpack(text);
    if (recovery.unsupported) throw new Error('原始数据使用不支持的版本。请使用对应版本读取。');
    const options = [];
    if (recovery.data) options.push({ label: '原有成绩和设置', data: recovery.data });
    if (recovery.backup) options.push({ label: '原手动备份', data: recovery.backup.data });
    options.push(...recovery.history.map(point => ({ label: `自动恢复点 · ${point.reason}`, data: point.data })));
    if (recovery.data && recovery.issues.length) recovery.originals = [...new Set([...recovery.originals, text])];
    return { options, bundle: recovery.data ? recovery : null };
  }

  function migratePreview() {
    const incoming = state.recoveryBundle;
    if (!incoming || !canWrite()) return;
    const expected = wire;
    const lines = [
      `当前：${describe(envelope.data)}`,
      `迁移后：${describe(incoming.data)}`,
      `源文件中有效的手动备份：${incoming.backup ? '1' : '0'} 份，自动恢复点：${incoming.history.length} 份。`,
      `源端隔离原件 ${fmt(incoming.originals.length)} 份，目标现有隔离原件 ${fmt(envelope.originals.length)} 份，合并后可分别导出。`,
      '目标现有原始存储会完整放入隔离区，包含原手动备份和恢复点。容量不足时整次迁移会取消。'
    ];
    if (incoming.issues.length) lines.push('源文件含无法恢复的部分，原始内容会放入隔离区。');
    ask('预览完整迁移', lines.join('\n'), '确认完整迁移', () => mutate(current => ({
      ...incoming,
      backup: incoming.backup ?? current.backup,
      originals: [...new Set([...incoming.originals, ...(expected === null ? [] : [expected])])],
      generation: model.id()
    }), { recovery: true, expected, preserveHistory: true, message: '完整迁移成功。同步已暂停，请核对当前记录、手动备份和恢复点。' }));
  }
  function deleteOriginal(index) {
    if (!canEdit() || typeof envelope.originals[index] !== 'string') return;
    const expected = wire;
    ask('删除隔离原件', '请先将完整原件导出并确认已保存。删除后此入口将无法取回该副本。', '继续确认', () => {
      ask('确认永久删除此副本', '仅删除选中的隔离原件。保留当前成绩、手动备份、恢复点和其他隔离原件。', '永久删除原件', () => mutate(current => ({
        ...current, originals: current.originals.filter((_, currentIndex) => currentIndex !== index)
      }), { expected, deleteOriginalIndex: index, preserveHistory: true, message: '选中的隔离原件已删除。' }));
    });
  }
  function clearSamples() {
    if (!canEdit()) return;
    const expected = wire;
    ask('清除示例数据', '这会删除所有标记为示例的考试。你的考试和设置会保留。', '清除示例', () => mutate(current => ({ ...current, data: { ...current.data, exams: current.data.exams.filter(e => !e.sample) }, history: withPoint(current, '清除示例前') }), { expected, message: '示例数据已清除。' }));
  }
  const setTheme = theme => mutate(current => ({ ...current, data: { ...current.data, settings: { ...current.data.settings, theme } } }));

  function deleteExam(exam) {
    if (!canEdit()) return;
    const version = recordVersion(envelope, exam.id), generation = envelope.generation;
    ask('删除考试记录', `确定删除「${exam.name}」？可在考试管理或设置中撤销。`, '删除考试', () => mutate(current => {
      ensureCurrent(current, exam, version, generation);
      const recordVersions = { ...current.recordVersions };
      delete recordVersions[exam.id];
      return { ...current, data: { ...current.data, exams: current.data.exams.filter(e => e.id !== exam.id) }, history: withPoint(current, '删除考试前', exam.id), recordVersions };
    }, { changeData: true, message: '考试记录已删除，可撤销。' }));
  }
  function undoDelete(id) {
    return mutate(current => {
      const point = current.history.find(item => item.id === id);
      const exam = point?.data.exams.find(item => item.id === point.deletedId);
      if (!exam || current.data.exams.some(item => item.id === exam.id)) throw new Error('该记录已恢复，或恢复点已过期。');
      return { ...current, data: { ...current.data, exams: [...current.data.exams, exam] }, history: current.history.map(item => item.id === id ? { ...item, deletedId: null } : item), recordVersions: { ...current.recordVersions, [exam.id]: model.id() } };
    }, { changeData: true, message: '已恢复删除的考试，其他记录保留。' });
  }

  function closeMore() {
    if (moreMenu.open) moreMenu.close();
    moreToggle.setAttribute('aria-expanded', 'false');
  }
  moreToggle.addEventListener('click', () => {
    moreMenu.showModal();
    moreToggle.setAttribute('aria-expanded', 'true');
    (moreMenu.querySelector('[aria-current]') ?? moreMenu.querySelector('a')).focus();
  });
  get('more-close').addEventListener('click', closeMore);
  moreMenu.addEventListener('close', () => {
    if (!moreMenu.open) moreToggle.setAttribute('aria-expanded', 'false');
  });
  moreMenu.addEventListener('click', event => {
    if (event.target !== moreMenu) return;
    const r = moreMenu.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeMore();
  });
  mobileLayout.addEventListener('change', () => { if (!mobileLayout.matches) closeMore(); });
  function mobileNavigation(event) {
    const link = event.target.closest('a[data-page]');
    if (link) closeMore();
    if (link && link.dataset.page === state.page) {
      event.preventDefault();
      window.scrollTo(0, 0);
      main.focus({ preventScroll: true });
    }
  }
  document.querySelector('.mobile-nav').addEventListener('click', mobileNavigation);
  moreMenu.addEventListener('click', mobileNavigation);
  get('quick-add').addEventListener('click', () => openExam());
  get('retry-lock').addEventListener('click', () => checkWriteLock(true));
  get('exam-retry-lock').addEventListener('click', () => checkWriteLock(true));
  get('exam-draft').addEventListener('click', () => exportDraft(form, 'exam'));
  get('exam-load-draft').addEventListener('click', () => get('exam-draft-file').click());
  get('exam-draft-file').addEventListener('change', restoreExamDraft);
  examDialog.addEventListener('close', () => {
    if (!examDialog.open) lastEntry = null;
    pwa.render();
  });
  confirmDialog.addEventListener('close', pwa.render);
  get('theme-toggle').addEventListener('click', () => setTheme(data().settings.theme === 'dark' ? 'light' : 'dark'));
  get('skip-main').addEventListener('click', event => { event.preventDefault(); main.focus(); });
  // Include collapsed and disabled controls. A partially typed number can have an empty value.
  function examSnapshot() {
    return JSON.stringify([...get('exam-fields').querySelectorAll('[name]')].map(el =>
      [el.name, el.value, el.validity.badInput]));
  }
  function examDirty() {
    return examDialog.open && state.editBase.snapshot !== examSnapshot();
  }
  function requestExamClose() {
    if (examSaving || confirmDialog.open || !examDialog.open) return;
    if (!examDirty()) { examDialog.close(); return; }
    const original = state.editBase;
    ask('放弃未保存的修改？', '这场考试的修改尚未保存。继续编辑可保留全部输入。', '放弃修改', () => {
      if (examDialog.open && original === state.editBase) examDialog.close();
    }, '继续编辑');
  }
  ['exam-close', 'exam-cancel'].forEach(id => get(id).addEventListener('click', requestExamClose));
  examDialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!composing) requestExamClose();
  });
  form.addEventListener('input', previewTotal);
  form.addEventListener('change', previewTotal);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!canEdit() || composing || get('exam-save').disabled) return;
    get('exam-save').disabled = true;
    examSaving = true;
    try {
      const submitted = examSnapshot();
      const exam = model.cleanExam(readExam());
      const base = state.editing;
      const { existing, version, generation } = state.editBase;
      const savedVersion = model.id();
      await mutate(current => {
        if (existing) ensureCurrent(current, base, version, generation);
        else if (current.generation !== generation || current.data.exams.some(item => item.id === exam.id)) throw new Error('当前数据已被替换。请重新打开新增表单。');
        const exams = existing ? current.data.exams.map(item => item.id === exam.id ? exam : item) : [...current.data.exams, exam];
        return { ...current, data: { ...current.data, exams }, recordVersions: { ...current.recordVersions, [exam.id]: savedVersion } };
      }, { changeData: true, quiet: true, message: '考试记录已保存。可在设置中导出独立 JSON 备份。' });
      if (state.editing === base && examDialog.open) {
        if (examSnapshot() === submitted) examDialog.close();
        else {
          // A lock wait can outlast an edit. Keep any later changes in the open form.
          state.editing = exam;
          state.editBase = { ...state.editBase, existing: true, snapshot: submitted, version: savedVersion };
          get('form-error').textContent = '提交时的内容已保存，之后的修改尚未保存。';
        }
      }
    } catch (error) {
      const output = get('form-error');
      if (examDialog.open) {
        output.textContent = error.message;
        get('exam-draft').hidden = false;
        if (mobileLayout.matches) pwa.focusEntry(output);
        else output.focus();
      }
      else toast(error.message, true);
    } finally { examSaving = false; showLockState(); pwa.render(); }
  });
  function handleAction(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const exam = data().exams.find(e => e.id === button.dataset.id);
    const entry = state.recoveryFile[Number(button.dataset.index)];
    switch (button.dataset.action) {
      case 'add': openExam(); break;
      case 'detail': if (exam) openDetail(exam); break;
      case 'edit': if (exam) { if (drawer.open) drawer.close(); openExam(exam, true); } break;
      case 'delete': if (exam) deleteExam(exam); break;
      case 'verify': batchVerify(); break;
      case 'add-stage':
      case 'add-milestone': {
        const isStage = button.dataset.action === 'add-stage';
        const list = get(isStage ? 'stage-list' : 'milestone-list');
        if (!canEdit() || list.children.length >= 40) { toast('每类最多可保存 40 项。', true); break; }
        list.insertAdjacentHTML('beforeend', isStage ? stageRow() : milestoneRow());
        list.lastElementChild.querySelector('input, select').focus();
        markPlanDirty();
        break;
      }
      case 'remove-goal': if (canEdit()) { button.closest('.plan-row').remove(); markPlanDirty(); } break;
      case 'clear-samples': clearSamples(); break;
      case 'undo': undoDelete(button.dataset.id); break;
      case 'reset-filter': state.from = ''; state.to = ''; state.filter='all'; render(); get('quick-filter').focus(); break;
      case 'swap': state.older = get('compare-b').value; state.newer = get('compare-a').value; render(); main.querySelector('[data-action="swap"]').focus(); break;
      case 'export': exportData(); break;
      case 'draft-plan': exportDraft(get('plan-form'), 'plan'); break;
      case 'import': get('import-file').click(); break;
      case 'inspect-raw': get('raw-file').click(); break;
      case 'migrate-raw': migratePreview(); break;
      case 'delete-original': deleteOriginal(Number(button.dataset.index)); break;
      case 'export-original': {
        const original = envelope.originals[Number(button.dataset.index)];
        if (original != null) offerFile(original, `Project650-隔离原件-${Number(button.dataset.index) + 1}.json`);
        break;
      }
      case 'export-candidate': if (entry) offerFile(JSON.stringify(entry.data, null, 2), 'Project650-恢复候选.json'); break;
      case 'use-raw': if (entry) replacePreview(entry.data, '预览原始数据恢复', '恢复原始数据前'); break;
      case 'export-raw': {
        try {
          const contents = model.readWire();
          if (contents === null) toast('浏览器没有可下载的原始数据。', true);
          else offerFile(contents, 'Project650-原始存储.json');
        } catch { toast('浏览器当前无法读取本地存储。', true); }
        break;
      }
      case 'backup': {
        const saveBackup = () => mutate(current => ({ ...current, backup: { at: model.now(), data: current.data } }), { expected: backupWire, message: '手动本地备份已创建。独立 JSON 备份请使用导出。' });
        const backupWire = wire;
        if (envelope.backup) ask('覆盖手动备份', '当前成绩和设置将保存为新的手动备份。已有自动恢复点会保留。', '覆盖手动备份', saveBackup);
        else saveBackup();
        break;
      }
      case 'restore': {
        const backup = envelope.backup;
        if (backup) replacePreview(backup.data, '预览手动备份', '恢复手动备份前', '恢复手动备份');
        break;
      }
      case 'restore-point': {
        const point = envelope.history.find(entry => entry.id === button.dataset.id);
        if (point) replacePreview(point.data, '预览自动恢复点', '恢复自动恢复点前', '恢复此版本');
        break;
      }
    }
  }
  main.addEventListener('click', handleAction);
  drawer.addEventListener('click', handleAction);
  main.addEventListener('input', event => {
    const input = event.target;
    if (!input.closest('#plan-form')) return;
    if (input.dataset.subject) get('plan-form').elements.namedItem(`subject-${input.dataset.subject}`).value = input.value;
    else if (input.name.startsWith('subject-')) get('plan-form').querySelector(`[data-subject="${input.name.slice(8)}"]`).value = input.value;
    markPlanDirty();
  });
  main.addEventListener('change', async event => {
    const input = event.target;
    if (input.id === 'select-pending') { main.querySelectorAll('.pending-exam').forEach(box=>{box.checked=input.checked;}); return; }
    if (input.name === 'milestone-subject') {
      input.closest('.plan-row').querySelector('[name="milestone-score"]').max = subjects.find(s=>s.id===input.value).max;
      return;
    }
    if (input.name === 'theme') {
      await setTheme(input.value);
      main.querySelector('input[name="theme"]:checked')?.focus();
      return;
    }
    if ((input.id === 'import-file' || input.id === 'raw-file') && input.files[0]) {
      const file = input.files[0];
      input.value = '';
      const raw = input.id === 'raw-file';
      const attempt = ++importAttempt;
      if (raw) {
        state.recoveryFile = [];
        state.recoveryBundle = null;
        render();
      }
      try {
        if (file.size > model.limits.importBytes) throw new Error('文件超过 8 MiB，已停止读取。');
        const text = (await file.text()).replace(/^\uFEFF/, '');
        if (attempt !== importAttempt || state.page !== 'settings' || confirmDialog.open) return;
        refresh();
        if (raw) {
          const { options, bundle } = readRecovery(text);
          state.recoveryFile = options;
          state.recoveryBundle = bundle;
          render();
          if (!state.recoveryFile.length) toast('文件中没有通过校验的成绩或备份。原文件未改变。', true);
        } else {
          const imported = model.cleanData(JSON.parse(text));
          replacePreview(imported, '预览 JSON 导入', '导入前', '导入并替换');
        }
      } catch (error) {
        if (attempt !== importAttempt || state.page !== 'settings') return;
        if (raw) { state.recoveryFile = []; state.recoveryBundle = null; render(); }
        toast(`导入失败：${error.message}`, true);
      }
      return;
    }
    const handlers = { 'quick-filter': 'filter', 'filter-from': 'from', 'filter-to': 'to', 'analysis-subject': 'subject', 'rank-subject': 'rank', 'compare-a': 'older', 'compare-b': 'newer' };
    if (Object.hasOwn(handlers, input.id)) {
      state[handlers[input.id]] = input.value;
      render();
      get(input.id)?.focus({ preventScroll: true });
    }
  });
  main.addEventListener('submit', event => {
    if (event.target.id !== 'plan-form') return;
    event.preventDefault();
    if (canEdit()) void savePlan(event.target);
  });
  window.addEventListener('hashchange', () => {
    closeMore();
    const destination = location.hash;
    if (state.page === 'goals' && state.goalDirty && destination !== '#goals') {
      history.replaceState(history.state, '', '#goals');
      if (!confirmDialog.open) ask('离开目标管理？', '目标表单有未保存的改动。取消后可以继续编辑、保存或导出计划草稿。', '放弃改动并离开', () => {
        state.goalDirty = false;
        location.hash = destination;
      });
      return;
    }
    render();
  });
  window.addEventListener('beforeunload', event => {
    if (!state.goalDirty && !examDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('storage', event => {
    if (event.key !== model.key && event.key !== null) return;
    refresh();
    render();
  });
  const editingLocal = () => examDialog.open || confirmDialog.open || fileDialog.open || drawer.open || state.goalDirty;
  if (window.Project650Cloud && window.Project650Sync) {
    sync = window.Project650Sync({
      ask, snapshot:data, ready: canEdit, busy: () => editingLocal() || pendingWrites > 0,
      exportCopy: contents => offerFile(contents,'Project650-同步恢复点.json'),
      apply: (incoming, expected, verifySession, fromPoint=false) => mutate(current => {
        verifySession();
        if (editingLocal() || pendingWrites > 1) throw new Error('BUSY');
        return { ...current, data:incoming, generation:model.id(), recordVersions:{},
          history:withPoint(current,fromPoint?'同步恢复点还原前':'云端替换前') };
      }, { expected, changeData:true, quiet:true, fromCloud:true, message:fromPoint?'已恢复本机版本，自动同步已关闭。':'已采用云端版本。替换前的记录可在设置中心恢复。' })
    });
  }
  pwa.guard(() => examDialog.open || confirmDialog.open || fileDialog.open || state.goalDirty || pendingWrites > 0 || sync?.working);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && writeMode === 'readonly') void checkWriteLock();
  });
  render();
  setInterval(() => {
    if (state.page !== 'dashboard' || !get('gaokao-countdown')) return;
    get('gaokao-countdown').textContent = countdown(data().plan.expectedDate);
    get('next-countdown').textContent = countdown(data().plan.next?.date);
    main.querySelector('.page-heading p').textContent = insights.today();
  }, 30000);
  void checkWriteLock().then(() => sync?.wake());
})();
