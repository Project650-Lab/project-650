'use strict';

// 数据层独立于界面。保存带版本的 JSON，便于以后扩展和迁移。
window.Project650Model = (() => {
  const subjects = [
    { id: 'chinese', label: '语文', max: 150, color: '#5978fa' },
    { id: 'math', label: '数学', max: 150, color: '#845ee6' },
    { id: 'english', label: '英语', max: 150, color: '#2499a4' },
    { id: 'physics', label: '物理', max: 100, color: '#e3834b', graded: true },
    { id: 'chemistry', label: '化学', max: 100, color: '#d96d9e', graded: true },
    { id: 'biology', label: '生物', max: 100, color: '#4b9b66', graded: true }
  ];
  const key = 'project650.v1';
  const trust = { verified: '已核实', pending: '待核实', estimate: '考后估分', sample: '示例数据' };
  const scoring = { standard: '高考目标口径', school: '校内计分口径', raw: '裸分口径' };
  const limits = { importBytes: 8 * 1024 * 1024, storageChars: 2 * 1024 * 1024, history: 3 };
  const round = value => {
    const scaled = Math.abs(value) * 100;
    return Math.sign(value) * (Math.round(scaled + Number.EPSILON * Math.max(1, scaled)) / 100);
  };
  const sum = values => round(values.reduce((total, value) => total + value, 0));
  // Example goals for a fresh workspace. Persisted goals always come from the stored data.
  const defaults = () => ({ theme: 'light', goal: 600, subjectGoals: Object.fromEntries(subjects.map(s => [s.id, s.max * 0.8])) });
  const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const blankSubject = s => ({ max: s.max, raw: null, assigned: null, classRank: null, gradeRank: null });
  const blankExam = () => {
    const today = new Date();
    const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    return { id: id(), name: '', date, subjects: Object.fromEntries(subjects.map(s => [s.id, blankSubject(s)])), classRank: null, gradeRank: null, classSize: null, gradeSize: null, notes: '', sample: false, createdAt: Date.now(), trust: 'pending', scoring: 'standard' };
  };
  function initial() {
    const examples = [
      ['开学摸底', '2026-09-03', [106, 104, 119, 65, 73, 82]],
      ['九月月考', '2026-09-25', [108, 110, 122, 67, 79, 84]],
      ['阶段检测', '2026-10-12', [107, 114, 123, 70, 84, 85]],
      ['十月月考', '2026-10-28', [110, 112, 122, 70, 82, 84]],
      ['期中考试', '2026-11-12', [113, 117, 126, 74, 86, 88]],
      ['十一月联考', '2026-11-27', [115, 122, 128, 78, 88, 90]]
    ];
    return { version: 1, extensionVersion: 1, settings: defaults(), plan: defaultPlan(), exams: examples.map(([name, date, scores], index) => {
      const exam = { ...blankExam(), id: `sample-${index}`, name, date, sample: true, trust: 'sample', createdAt: index };
      subjects.forEach((s, i) => {
        exam.subjects[s.id].raw = s.graded ? scores[i] - 6 : scores[i];
        if (s.graded) exam.subjects[s.id].assigned = scores[i];
      });
      return exam;
    }) };
  }
  const score = (exam, s) => exam.scoring === 'raw' ? exam.subjects[s.id].raw : exam.subjects[s.id].assigned ?? exam.subjects[s.id].raw;
  const total = exam => {
    const values = subjects.map(s => score(exam, s));
    return values.every(v => v !== null) ? sum(values) : null;
  };
  const maxTotal = exam => sum(subjects.map(s => exam.subjects[s.id].max));
  const rate = (value, max) => value === null || max === null ? null : value / max * 100;
  const standardSubject = (exam, s) => exam.scoring === 'standard' && exam.subjects[s.id].max === s.max;
  const standard = exam => subjects.every(s => standardSubject(exam, s));
  const assignedUsed = (exam, subject) => Boolean(subject.graded && exam.scoring !== 'raw' && exam.subjects[subject.id].assigned !== null);
  const scale = (exam, subject = 'total') => `${exam.scoring}/${subjects.filter(s => subject === 'total' || s.id === subject).map(s => `${exam.subjects[s.id].max}:${assignedUsed(exam,s) ? 'assigned' : 'raw'}`).join('/')}`;
  const standardTotal = sum(subjects.map(s => s.max));
  const average = values => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  const sorted = exams => [...exams].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const active = exams => sorted(exams.some(e => !e.sample) ? exams.filter(e => !e.sample) : exams);

  function object(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}格式无效。`);
    return value;
  }
  function number(value, label, { min = 0, max = 10000, optional = true, integer = false } = {}) {
    if (value === null || value === undefined) {
      if (optional) return null;
    } else if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (integer ? Number.isInteger(value) : round(value) === value)) {
      return value;
    }
    throw new Error(`${label}需为 ${min}–${max} 之间${integer ? '的整数' : '、最多两位小数的数字'}。`);
  }
  function string(value, label, max, required = false) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error(`${label}无效或过长。`);
    return value.trim();
  }
  function validDate(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
  }
  function rank(value, size, label) {
    return number(value, label, { min: 1, max: size ?? 1000000, integer: true });
  }
  function cleanExam(source) {
    object(source, '考试');
    if (!validDate(source.date)) throw new Error('考试日期无效。');
    if (typeof source.sample !== 'boolean') throw new Error('示例标记无效。');
    const name = string(source.name, '考试名称', 100, true);
    const classSize = rank(source.classSize, null, '班级人数');
    const gradeSize = rank(source.gradeSize, null, '年级人数');
    if (classSize !== null && gradeSize !== null && classSize > gradeSize) throw new Error('班级人数不能大于年级人数。');
    object(source.subjects, '考试科目');
    const entries = subjects.map(s => {
      const row = object(source.subjects[s.id], s.label);
      const max = number(row.max, `${s.label}满分`, { min: 0.01, optional: false });
      return [s.id, { max, raw: number(row.raw, `${s.label}裸分`, { max }), assigned: s.graded ? number(row.assigned, `${s.label}赋分`, { max }) : null, classRank: rank(row.classRank, classSize, `${s.label}班级排名`), gradeRank: rank(row.gradeRank, gradeSize, `${s.label}年级排名`) }];
    });
    const confidence = source.trust === undefined ? (source.sample ? 'sample' : 'pending') : source.trust;
    const basis = source.scoring === undefined ? 'standard' : source.scoring;
    if (typeof confidence !== 'string' || !Object.hasOwn(trust, confidence) || (confidence === 'sample') !== source.sample) throw new Error('成绩可信度与示例标记不一致。');
    if (typeof basis !== 'string' || !Object.hasOwn(scoring, basis)) throw new Error('考试计分口径无效。');
    return { id: string(source.id, '考试编号', 100, true), name, date: source.date, subjects: Object.fromEntries(entries), classRank: rank(source.classRank, classSize, '总分班级排名'), gradeRank: rank(source.gradeRank, gradeSize, '总分年级排名'), classSize, gradeSize, notes: string(source.notes ?? '', '考试总结', 10000), sample: source.sample, createdAt: number(source.createdAt, '创建时间', { max: Number.MAX_SAFE_INTEGER, optional: false, integer: true }), trust: confidence, scoring: basis };
  }
  function cleanSettings(source) {
    object(source, '设置');
    object(source.subjectGoals, '各科目标');
    if (!['light', 'dark'].includes(source.theme)) throw new Error('主题设置无效。');
    return { theme: source.theme, goal: number(source.goal, '总分目标', { min: 0.01, max: 60000, optional: false }), subjectGoals: Object.fromEntries(subjects.map(s => [s.id, number(source.subjectGoals[s.id], `${s.label}目标`, { min: 0.01, optional: false })])) };
  }
  function defaultPlan() {
    const today = new Date();
    const year = today.getFullYear() + (today >= new Date(today.getFullYear(), 5, 8) ? 1 : 0);
    return { expectedDate: `${year}-06-07`, next: null, stages: [], strategies: Object.fromEntries(subjects.map(s => [s.id, ''])), milestones: [] };
  }
  function cleanPlan(source) {
    object(source, '学习目标计划');
    if (!validDate(source.expectedDate)) throw new Error('预计高考日期无效。');
    function timed(target, label) {
      object(target, label);
      if (!validDate(target.date)) throw new Error(`${label}日期无效。`);
      return { name: string(target.name, `${label}名称`, 100, true), date: target.date, score: number(target.score, `${label}分数`, { min: 0.01, max: standardTotal, optional: label === '下次考试' }) };
    }
    function list(rows, label, read) {
      if (!Array.isArray(rows) || rows.length > 40) throw new Error(`${label}最多 40 项。`);
      const result = rows.map(row => ({ ...read(row), id: string(row.id, `${label}编号`, 100, true) }));
      if (new Set(result.map(row => row.id)).size !== result.length) throw new Error(`${label}编号重复。`);
      return result;
    }
    const next = source.next == null ? null : timed(source.next, '下次考试');
    const stages = list(source.stages, '阶段目标', row => timed(row, '阶段目标'));
    const milestones = list(source.milestones, '单科里程碑', row => {
      object(row, '单科里程碑');
      const subject = subjects.find(s => s.id === row.subject);
      if (!subject) throw new Error('里程碑科目无效。');
      return { subject: subject.id, score: number(row.score, '里程碑分数', { min: 0.01, max: subject.max, optional: false }) };
    });
    object(source.strategies, '学科策略');
    return { expectedDate: source.expectedDate, next, stages, strategies: Object.fromEntries(subjects.map(s => [s.id, string(source.strategies[s.id], '学科策略', 3000)])), milestones };
  }
  const unsupportedData = source => (source?.version !== undefined && source.version !== 1) || (source?.extensionVersion !== undefined && source.extensionVersion !== 1);
  function cleanData(source) {
    object(source, '数据文件');
    if (source.version !== 1 || unsupportedData(source) || !Array.isArray(source.exams)) throw new Error('无法识别此 Project 650 数据文件版本。');
    const legacy = source.extensionVersion === undefined;
    const exams = source.exams.map((exam, index) => {
      if (!legacy && (exam?.trust === undefined || exam?.scoring === undefined)) throw new Error(`第 ${index + 1} 条考试缺少可信度或计分口径。`);
      try { return cleanExam(exam); } catch (error) { throw new Error(`第 ${index + 1} 条考试记录：${error.message}`); }
    });
    if (new Set(exams.map(e => e.id)).size !== exams.length) throw new Error('数据中存在重复的考试编号。');
    return { version: 1, extensionVersion: 1, settings: cleanSettings(source.settings), plan: legacy && source.plan === undefined ? defaultPlan() : cleanPlan(source.plan), exams };
  }
  const isoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
  const emptyData = () => ({ version: 1, extensionVersion: 1, exams: [], settings: defaults(), plan: defaultPlan() });
  function readSnapshot(source, automatic = false) {
    object(source, '备份');
    // V0.1 的备份时间允许旧版已接受的字符串。
    const at = string(source.at, '备份日期', 40, true);
    const data = cleanData(source.data);
    if (!automatic) return { at, data };
    return { at, data, id: string(source.id, '恢复点编号', 100, true), reason: string(source.reason, '恢复原因', 100, true), deletedId: source.deletedId == null ? null : string(source.deletedId, '已删考试编号', 100, true) };
  }
  function unpack(value) {
    const result = { data: null, backup: null, history: [], originals: [], lastExportAt: null, exportedThrough: null, lastChangeAt: null, generation: null, recordVersions: {}, issues: [], unsupported: false };
    if (value === null) return { ...result, data: initial() };
    let envelope;
    try { envelope = object(JSON.parse(value), '本地存储'); } catch {
      return { ...result, issues: ['当前存储无法解析。'] };
    }
    const readPart = (label, read) => {
      try { return read(); } catch { result.issues.push(`${label}未通过校验。`); return null; }
    };
    result.unsupported = unsupportedData(envelope.data);
    result.data = readPart('当前成绩和设置', () => cleanData(envelope.data));
    if (envelope.backup != null) result.backup = readPart('手动备份', () => readSnapshot(envelope.backup));
    if (envelope.history != null) {
      if (Array.isArray(envelope.history)) {
        const seen = new Set();
        result.history = envelope.history.map((point, index) => readPart(`第 ${index + 1} 个自动恢复点`, () => {
          const snapshot = readSnapshot(point, true);
          if (seen.has(snapshot.id)) throw new Error('恢复点编号重复。');
          seen.add(snapshot.id);
          return snapshot;
        })).filter(Boolean);
      } else result.issues.push('自动恢复点未通过校验。');
    }
    if (envelope.originals != null) {
      if (Array.isArray(envelope.originals)) result.originals = envelope.originals.filter(value => typeof value === 'string');
      if (!Array.isArray(envelope.originals) || result.originals.length !== envelope.originals.length) result.issues.push('部分隔离原件未通过校验。可导出完整原始存储。');
    }
    result.lastExportAt = isoDate(envelope.lastExportAt) ? envelope.lastExportAt : null;
    result.exportedThrough = isoDate(envelope.exportedThrough) ? envelope.exportedThrough : result.lastExportAt;
    result.lastChangeAt = isoDate(envelope.lastChangeAt) ? envelope.lastChangeAt : null;
    result.generation = typeof envelope.generation === 'string' ? envelope.generation : null;
    if (envelope.recordVersions && typeof envelope.recordVersions === 'object') {
      result.recordVersions = Object.fromEntries(Object.entries(envelope.recordVersions).filter(([id, value]) => id.length <= 100 && typeof value === 'string' && value.length <= 100));
    }
    return result;
  }
  const readWire = () => localStorage.getItem(key);
  const load = () => unpack(readWire());
  function commit(envelope, { preserveHistory = false } = {}) {
    const { data, backup, originals, lastExportAt, exportedThrough, lastChangeAt, generation } = envelope;
    const recordVersions = Object.fromEntries(data.exams.filter(e => Object.hasOwn(envelope.recordVersions, e.id)).map(e => [e.id, envelope.recordVersions[e.id]]));
    if (preserveHistory && envelope.history.length > limits.history) throw new Error('原始文件的恢复点超过三份。可先逐份导出或恢复。');
    const history = envelope.history.slice(0, limits.history);
    const encode = () => JSON.stringify({ data, backup, history, originals, lastExportAt, exportedThrough, lastChangeAt, generation, recordVersions });
    let wire = encode();
    while (!preserveHistory && wire.length > limits.storageChars && history.length > 1) {
      history.pop();
      wire = encode();
    }
    if (wire.length > limits.storageChars) throw new Error('超过本站存储上限。请先导出 JSON。本次没有保存。');
    try { localStorage.setItem(key, wire); } catch { throw new Error('浏览器存储空间不足或写入受限。本次没有保存。'); }
    return { wire, discardedHistory: envelope.history.length - history.length };
  }
  async function locked(operation, signal) {
    const locks = navigator.locks;
    if (!locks?.request) throw new Error('浏览器不支持安全写入锁。');
    return locks.request(`${key}.write`, { mode: 'exclusive', signal }, lock => {
      if (!lock) throw new Error('未取得安全写入锁。');
      return operation();
    });
  }
  const now = () => new Date().toISOString();
  const point = (data, reason, deletedId = null) => ({ id: id(), at: now(), data, reason, deletedId });
  return { subjects, trust, scoring, key, limits, id, defaults, emptyData, blankExam, score, total, maxTotal, standard, standardSubject, assignedUsed, standardTotal, scale, rate, average, round, sorted, active, cleanExam, cleanSettings, cleanPlan, cleanData, validDate, unpack, readWire, load, commit, locked, now, point };
})();
