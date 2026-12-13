'use strict';

window.Project650Charts = (() => {
  const format = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);
  const palette = () => {
    const css = getComputedStyle(document.documentElement);
    return Object.fromEntries(['accent', 'purple', 'muted', 'grid', 'surface', 'ink', 'chart-fill'].map(key => [key, css.getPropertyValue(`--${key}`).trim()]));
  };
  function mount(canvas, draw) {
    const drawFrame = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.font = width <= 480 ? '13px system-ui, sans-serif' : '12px system-ui, sans-serif';
      draw(ctx, width, height, palette());
    };
    const observer = new ResizeObserver(drawFrame);
    observer.observe(canvas);
    drawFrame();
    return () => observer.disconnect();
  }
  function line(canvas, dates, series, { rank = false, unit = '', references = [], onInspect, onSelect } = {}) {
    let hit = [];
    const locate = event => {
      const { left, top } = canvas.getBoundingClientRect();
      let best = null, distance = 19;
      for (const node of hit) {
        const d = Math.hypot(event.clientX - left - node.x, event.clientY - top - node.y);
        if (d < distance) { best = node; distance = d; }
      }
      return best?.index ?? null;
    };
    const inspect = event => { const index = locate(event); canvas.style.cursor = index === null ? '' : 'pointer'; onInspect?.(index); };
    const select = event => { const index = locate(event); if (index !== null) onSelect?.(index); };
    const leave = () => onInspect?.(null);
    if (onSelect) {
      canvas.addEventListener('pointermove', inspect);
      canvas.addEventListener('pointerleave', leave);
      canvas.addEventListener('click', select);
    }
    const stop = mount(canvas, (ctx, width, height, colors) => {
      const values = series.flatMap(s => s.values.filter(v => v !== null));
      if (!values.length) return;
      hit = [];
      values.push(...references.map(item => item.value));
      const min = values.reduce((bound, value) => Math.min(bound, value), Infinity);
      const max = values.reduce((bound, value) => Math.max(bound, value), -Infinity);
      const isPercent = unit === '%';
      const margin = Math.max((max - min) * 0.12, isPercent ? 0.05 : rank ? 1 : 3);
      const range = (max - min + margin * 2) / 4;
      const power = 10 ** Math.floor(Math.log10(range));
      const suggestedStep = ([1, 2, 2.5, 5, 10].find(n => n * power >= range) ?? 10) * power;
      const step = rank && !isPercent ? Math.max(1, Math.ceil(suggestedStep)) : Math.max(0.01, suggestedStep);
      const low = Math.max(rank && !isPercent ? 1 : 0, Math.floor((min - margin) / step) * step);
      const upper = Math.ceil((max + margin - low) / step) * step + low;
      const high = isPercent ? Math.min(100, upper) : upper;
      const ticks = [];
      for (let value = low; value <= high + step * .001; value += step) ticks.push(value);
      const left = Math.max(37, ...ticks.map(v => ctx.measureText(format(v) + unit).width + 12));
      const right = width - 16, top = 16, bottom = height - 32;
      const x = i => dates.length === 1 ? (left + right) / 2 : left + (right - left) * i / (dates.length - 1);
      const y = v => top + (bottom - top) * (rank ? (v - low) / (high - low) : (high - v) / (high - low));
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.strokeStyle = colors.grid;
      ctx.fillStyle = colors.muted;
      ctx.lineWidth = 1;
      for (const value of ticks) {
        const pos = y(value);
        ctx.beginPath(); ctx.moveTo(left, pos); ctx.lineTo(right, pos); ctx.stroke();
        ctx.fillText(format(value) + unit, left - 9, pos);
      }
      const acrossYears = dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4);
      const label = i => acrossYears ? dates[i].replace(/-/g, '/') : dates[i].slice(5).replace('-', '/');
      // Reserve both endpoints before placing intermediate dates. Edge labels are not centered.
      const final = dates.length - 1;
      const textWidth = i => ctx.measureText(label(i)).width;
      ctx.textAlign = final ? 'left' : 'center';
      ctx.fillText(label(0), x(0), bottom + 20);
      if (final) {
        const lastStart = right - textWidth(final);
        let occupied = left + textWidth(0);
        ctx.textAlign = 'center';
        for (let i = 1; i < final; i++) {
          const half = textWidth(i) / 2;
          if (x(i) - half < occupied + 14 || x(i) + half + 14 > lastStart) continue;
          ctx.fillText(label(i), x(i), bottom + 20);
          occupied = x(i) + half;
        }
        ctx.textAlign = 'right';
        if (lastStart >= occupied + 5) ctx.fillText(label(final), right, bottom + 20);
        else ctx.fillText(label(final), right, bottom + 20, Math.max(1, right - occupied - 5));
      }
      if (series.length === 1 && series[0].values.length > 1 && series[0].values.every(v => v !== null)) {
        const gradient = ctx.createLinearGradient(0, top, 0, bottom);
        gradient.addColorStop(0, colors['chart-fill']); gradient.addColorStop(1, colors.surface);
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.moveTo(x(0), bottom);
        series[0].values.forEach((v, i) => ctx.lineTo(x(i), y(v)));
        ctx.lineTo(x(final), bottom); ctx.closePath(); ctx.fill();
      }
      references.forEach((item, i) => {
        ctx.strokeStyle = i === 0 ? colors.purple : colors.muted;
        ctx.lineWidth = 1.5; ctx.setLineDash(i === 0 ? [6, 5] : [2, 4]);
        ctx.beginPath(); ctx.moveTo(left, y(item.value)); ctx.lineTo(right, y(item.value)); ctx.stroke();
        ctx.setLineDash([]);
      });
      series.forEach((s, index) => {
        const color = s.color ?? (index ? colors.purple : colors.accent);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.lineWidth = 2.6;
        ctx.beginPath();
        s.values.forEach((v, i) => {
          if (v === null) return;
          if (onSelect) hit.push({ x: x(i), y: y(v), index: i });
          if (i === 0 || s.values[i - 1] === null) ctx.moveTo(x(i), y(v));
          else ctx.lineTo(x(i), y(v));
        });
        ctx.stroke();
        s.values.forEach((v, i) => {
          if (v === null) return;
          const isolated = (i === 0 || s.values[i - 1] === null) && (i === final || s.values[i + 1] === null);
          if (!isolated && i < final && x(1) - x(0) < 16) return;
          ctx.beginPath(); ctx.arc(x(i), y(v), i === final ? 4.5 : 3.25, 0, 2 * Math.PI);
          ctx.fillStyle = colors.surface; ctx.fill(); ctx.lineWidth = 2; ctx.stroke();
        });
      });
    });
    return () => {
      stop();
      if (onSelect) {
        canvas.removeEventListener('pointermove', inspect);
        canvas.removeEventListener('pointerleave', leave);
        canvas.removeEventListener('click', select);
      }
    };
  }
  function radar(canvas, labels, actual, targets) {
    return mount(canvas, (ctx, width, height, colors) => {
      const cx = width / 2, cy = height / 2, radius = Math.min(width / 2 - 42, height / 2 - 24);
      const ceiling = Math.max(100, ...targets);
      const point = (i, fraction) => {
        const angle = -Math.PI / 2 + i * Math.PI * 2 / labels.length;
        return [cx + Math.cos(angle) * radius * fraction, cy + Math.sin(angle) * radius * fraction];
      };
      const polygon = fractions => {
        ctx.beginPath();
        fractions.forEach((fraction, i) => i ? ctx.lineTo(...point(i, fraction)) : ctx.moveTo(...point(i, fraction)));
        ctx.closePath();
      };
      ctx.strokeStyle = colors.grid;
      for (let i = 1; i <= 5; i += 1) { polygon(labels.map(() => i / 5)); ctx.stroke(); }
      ctx.fillStyle = colors.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      labels.forEach((label, i) => {
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(...point(i, 1)); ctx.stroke();
        ctx.fillText(label, ...point(i, 1 + 17 / radius));
      });
      ctx.strokeStyle = colors.purple; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
      polygon(targets.map(value => value / ceiling)); ctx.stroke(); ctx.setLineDash([]);
      ctx.strokeStyle = colors.accent; ctx.lineWidth = 2; ctx.fillStyle = colors['chart-fill'];
      if (actual.every(value => value !== null)) {
        polygon(actual.map(value => value / ceiling)); ctx.fill(); ctx.stroke();
      }
      actual.forEach((value, i) => {
        if (value === null) return;
        const [px, py] = point(i, value / ceiling);
        ctx.beginPath(); ctx.arc(px, py, 3.3, 0, 2 * Math.PI);
        ctx.fillStyle = colors.surface; ctx.fill(); ctx.stroke();
      });
    });
  }
  return { line, radar };
})();
