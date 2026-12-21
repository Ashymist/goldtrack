'use strict';

/* ============================================================
   goldtrack — декомпозиция проблем + трекинг прогресса
   Планы: полотно (Part 1) и профиль (Part 2)
   ============================================================ */

// ---------- Утилиты ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtShort = d => {
  const dt = typeof d === 'string' ? new Date(d) : d;
  return dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
};
const dayKey = d => {
  const dt = typeof d === 'string' ? new Date(d) : d;
  const y = dt.getFullYear(), m = String(dt.getMonth() + 1).padStart(2, '0'), dd = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};
const stripHtml = h => {
  const t = document.createElement('div');
  t.innerHTML = h || '';
  return (t.textContent || '').trim();
};

const HUE_CATEGORIES = {}; // category id -> color

// ---------- Состояние ----------
const state = {
  graph: { blocks: {}, edges: [], nextId: 100 },
  settings: { avatar: '', displayName: 'Gold Tracker' },
  categories: {},
  progress: [],
  view: 'canvas'
};

// ---------- Трансформация полотна ----------
const cam = {
  x: 0, y: 0, scale: 1,
  min: 0.25, max: 2.5
};
const world = $('#world');
const cssWorld = () => {
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})`;
  world.style.transformOrigin = '0 0';
};
function screenToWorld(sx, sy) {
  const r = canvasView.getBoundingClientRect();
  return { x: (sx - r.left - cam.x) / cam.scale, y: (sy - r.top - cam.y) / cam.scale };
}

// ---------- Рендер сетки ----------
const bgCanvas = $('#bgCanvas');
const bgCtx = bgCanvas.getContext('2d');
function drawGrid() {
  const w = canvasView.clientWidth || document.documentElement.clientWidth;
  const h = canvasView.clientHeight || document.documentElement.clientHeight;
  bgCanvas.width = w;
  bgCanvas.height = h;
  const c = bgCtx;
  c.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
  const grid = 40;
  c.strokeStyle = '#222932';
  c.lineWidth = 1;
  const g = grid * cam.scale;
  if (g < 8) return;
  const ox = (cam.x % g + g) % g;
  const oy = (cam.y % g + g) % g;
  c.beginPath();
  for (let x = ox; x < bgCanvas.width; x += g) { c.moveTo(x, 0); c.lineTo(x, bgCanvas.height); }
  for (let y = oy; y < bgCanvas.height; y += g) { c.moveTo(0, y); c.lineTo(bgCanvas.width, y); }
  c.stroke();
}

// ---------- Рендер полотна ----------
function chipColor(b) {
  if (b.category && state.categories[b.category]) return state.categories[b.category].color;
  return '#3a4250';
}
function renderNodes() {
  const layer = $('#blocksLayer');
  layer.innerHTML = '';
  const list = Object.values(state.graph.blocks)
    .sort((a, b) => (a.z || 0) - (b.z || 0));
  for (const b of list) renderNode(layer, b);
}
function renderNode(layer, b) {
  const el = document.createElement('div');
  el.className = 'node' + (b.selected ? ' selected' : '');
  el.dataset.id = b.id;
  el.style.left = b.x + 'px';
  el.style.top = b.y + 'px';
  el.style.width = b.w + 'px';
  el.style.height = b.h + 'px';
  el.innerHTML =
    '<span class="cat-chip" data-cat="' + (b.category || '') + '" style="background:' + chipColor(b) + '"></span>' +
    '<span class="conn-handle" title="Потяните к другому блоку, чтобы соединить"></span>' +
    '<span class="resize-handle" title="Потяните, чтобы изменить размер"></span>' +
    '<span class="node-text"></span>';
  el.querySelector('.node-text').textContent = b.text || '';
  el.title = b.text || '';
  el.style.fontSize = nodeFontSize(b) + 'px';
  layer.appendChild(el);
}
const NODE_BASE_W = 150, NODE_BASE_H = 60, NODE_BASE_FS = 14;
const NODE_MIN_W = 90, NODE_MIN_H = 40;
function nodeFontSize(b) {
  const factor = Math.sqrt((Math.max(b.w, 1) * Math.max(b.h, 1)) / (NODE_BASE_W * NODE_BASE_H));
  return Math.max(8, Math.round(NODE_BASE_FS * factor * 10) / 10);
}

// Рендер рёбер (SVG): прямая линия, заканчивающаяся у края блока
function rectEdgePoint(cx, cy, w, h, ux, uy) {
  const hw = w / 2, hh = h / 2;
  const absUx = Math.abs(ux), absUy = Math.abs(uy);
  const t1 = absUx > 1e-6 ? hw / absUx : Infinity;
  const t2 = absUy > 1e-6 ? hh / absUy : Infinity;
  const t = Math.min(t1, t2);
  return { x: cx + ux * t, y: cy + uy * t };
}
function segRectIntersect(x1, y1, x2, y2, rx1, ry1, rx2, ry2) {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rx1, rx2 - x1, y1 - ry1, ry2 - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return true;
}
function renderEdges() {
  const svg = $('#svgEdges');
  svg.setAttribute('width', world.scrollWidth);
  svg.setAttribute('height', world.scrollHeight);
  svg.setAttribute('viewBox', `0 0 ${world.scrollWidth} ${world.scrollHeight}`);
  let html = '';
  state.graph.edges.forEach(e => {
    const bk = state.graph.blocks[e.source];
    const tk = state.graph.blocks[e.target];
    if (!bk || !tk) return;
    e.category = bk.category || '';
    const sx = bk.x + bk.w / 2, sy = bk.y + bk.h / 2;
    const tx = tk.x + tk.w / 2, ty = tk.y + tk.h / 2;
    const dx = tx - sx, dy = ty - sy;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const sIn = rectEdgePoint(sx, sy, bk.w, bk.h, ux, uy);
    const tIn = rectEdgePoint(tx, ty, tk.w, tk.h, -ux, -uy);
    const color = (e.category && state.categories[e.category]) ? state.categories[e.category].color : '#8892a0';
    const sel = selectedEdgeIds.has(e.id) ? ' selected' : '';
    html += `<line class="edge-hit" data-edge-id="${e.id}" x1="${sIn.x}" y1="${sIn.y}" x2="${tIn.x}" y2="${tIn.y}" stroke="transparent" stroke-width="16"/>`;
    html += `<line class="edge-line${sel}" data-edge-id="${e.id}" x1="${sIn.x}" y1="${sIn.y}" x2="${tIn.x}" y2="${tIn.y}" stroke="${color}" stroke-width="${sel ? 3 : 2}" stroke-linecap="round" marker-end="url(#arrow)"/>`;
  });
  // если в DOM ещё нет <defs>, создать их
  const oldDefs = svg.querySelector('defs');
  const defsHtml = oldDefs ? oldDefs.innerHTML : null;
  if (!defsHtml) {
    svg.innerHTML = '';
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
    marker.setAttribute('id', 'arrow');
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '9');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('orient', 'auto');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', '0 0, 10 5, 0 10');
    poly.setAttribute('fill', 'context-stroke');
    marker.appendChild(poly);
    defs.appendChild(marker);
    svg.appendChild(defs);
    svg.insertAdjacentHTML('beforeend', html);
  } else {
    svg.innerHTML = '<defs>' + defsHtml + '</defs>' + html;
  }
}

// ---------- Рендер профиля ----------
function renderAvatar() {
  $('#avatarBtn').style.backgroundImage = `url("${state.settings.avatar}")`;
  $('#profileAvatar').src = state.settings.avatar;
  $('#profileName').textContent = state.settings.displayName;
}
function renderCategoryUI() {
  renderCategoryPicker();
  renderCatSelect();
  renderCatLegend();
  renderCatManager();
}
function renderCatManager() {
  const box = $('#catManager');
  if (!box) return;
  box.innerHTML = '';
  const entries = Object.entries(state.categories);
  if (!entries.length) {
    const e = document.createElement('div');
    e.className = 'cat-empty';
    e.textContent = 'Нет категорий. Добавьте категорию на полотне.';
    box.appendChild(e);
    return;
  }
  entries.forEach(([id, c]) => {
    const row = document.createElement('div');
    row.className = 'cat-row';
    row.innerHTML = `
      <input type="color" class="cat-color" value="${escapeHtml(c.color)}" title="Цвет">
      <input type="text" class="cat-name" value="${escapeHtml(c.name)}" title="Название категории">
      <button class="cat-del" title="Удалить категорию">×</button>`;
    row.querySelector('.cat-color').addEventListener('input', ev => {
      state.categories[id].color = ev.target.value;
      saveCategories();
      renderCategoryPicker(); renderCatLegend(); renderEdges();
    });
    row.querySelector('.cat-name').addEventListener('change', ev => {
      const v = ev.target.value.trim();
      if (v) { state.categories[id].name = v; saveCategories(); renderCategoryPicker(); renderCatLegend(); }
    });
    row.querySelector('.cat-del').addEventListener('click', () => {
      delete state.categories[id];
      Object.values(state.graph.blocks).forEach(b => { if (b.category === id) b.category = ''; });
      saveCategories(); saveGraph();
      renderCatManager(); renderCatLegend(); renderCategoryPicker(); renderNodes(); renderEdges();
    });
    box.appendChild(row);
  });
}
function renderCategoryPicker() {
  const list = $('#catBarList');
  list.innerHTML = '';
  Object.entries(state.categories).forEach(([id, c]) => {
    const it = document.createElement('div');
    it.className = 'pick-item';
    it.dataset.cat = id;
    if (pickTarget && state.graph.blocks[pickTarget]?.category === id) it.classList.add('active');
    it.innerHTML = `<span class="pick-swatch" style="background:${c.color}"></span><span class="pick-cat-name">${escapeHtml(c.name)}</span><button class="pick-del" title="Удалить категорию">×</button>`;
    it.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target.classList.contains('pick-del')) return;
      assignCategory(id);
    });
    it.querySelector('.pick-del').addEventListener('click', e => {
      e.stopPropagation();
      delete state.categories[id];
      Object.values(state.graph.blocks).forEach(b => { if (b.category === id) b.category = ''; });
      saveCategories(); saveGraph();
      renderCategoryPicker(); renderCatLegend(); renderCatManager(); renderNodes(); renderEdges();
    });
    list.appendChild(it);
  });
  if (!Object.keys(state.categories).length) {
    const empty = document.createElement('div');
    empty.className = 'catbar-empty';
    empty.textContent = 'Нет категорий — добавьте первую.';
    list.appendChild(empty);
  }
}
let pickTarget = null;
function openCategoryPicker(ev, nodeId) {
  pickTarget = nodeId;
  renderCategoryPicker();
  $('#catBar').classList.remove('hidden');
}
function closeCategoryPicker() {
  $('#catBar').classList.add('hidden');
  pickTarget = null;
}
function assignCategory(id) {
  const b = state.graph.blocks[pickTarget];
  if (!b) return;
  // переключение: повторный клик снимает
  b.category = (b.category === id) ? '' : id;
  saveGraph();
  renderNodes(); renderEdges();
  renderCategoryPicker();
}
let catAddColor = '#2fb344';
// RGB-палитра (серые + оттенки)
const CAT_RGB = ['#35393f','#6b7280','#9aa4af','#c0c7d1','#ffffff','#f94144','#e8590c','#f4a261','#f5c542','#90be6d','#2fb344','#239e6c','#277da1','#386fa4','#4361ee','#7209b7','#b5179e','#d6336c','#8d5524','#743403'];
function recentCount() { return CAT_RGB.length; }
function renderCatAddPalette() {
  const recentBox = $('#catAddRecent');
  recentBox.innerHTML = '';
  // последние использованные цвета из существующих категорий
  const recent = [];
  Object.values(state.categories).forEach(c => { if (c.color) recent.push(c.color); });
  // уникальные в порядке появления (последние используют в конце)
  const recentUniq = [...new Set(recent)];
  if (!recentUniq.length) {
    const ph = document.createElement('div');
    ph.className = 'cp-ph';
    ph.textContent = 'Пока нет использованных цветов';
    recentBox.appendChild(ph);
  } else {
    recentUniq.slice(-8).reverse().forEach(c => {
      const sw = document.createElement('div');
      sw.className = 'cp' + (c === catAddColor ? ' sel' : '');
      sw.style.background = c;
      sw.addEventListener('click', () => { catAddColor = c; renderCatAddPalette(); });
      recentBox.appendChild(sw);
    });
  }
  const rgbBox = $('#catAddRgb');
  rgbBox.innerHTML = '';
  CAT_RGB.forEach(c => {
    const sw = document.createElement('div');
    sw.className = 'cp' + (c === catAddColor ? ' sel' : '');
    sw.style.background = c;
    sw.addEventListener('click', () => { catAddColor = c; renderCatAddPalette(); });
    rgbBox.appendChild(sw);
  });
}
function openCatAddModal() {
  $('#catAddName').value = '';
  catAddColor = state.categories[Object.keys(state.categories)[Object.keys(state.categories).length - 1]]?.color || '#2fb344';
  renderCatAddPalette();
  $('#catAddModal').classList.remove('hidden');
  setTimeout(() => $('#catAddName').focus(), 50);
}
function closeCatAddModal() { $('#catAddModal').classList.add('hidden'); }
function confirmCatAdd() {
  const name = $('#catAddName').value.trim();
  if (!name) { $('#catAddName').focus(); return; }
  const id = 'cat' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  state.categories[id] = { name, color: catAddColor };
  saveCategories();
  renderCategoryPicker();
  renderCatLegend();
  renderCatManager();
  closeCatAddModal();
}
function addCategory() { openCatAddModal(); }
async function saveCategories() {
  await api('categories', { method: 'PUT', body: JSON.stringify(state.categories) }).catch(e => console.error('save cat', e));
}
function renderCatSelect() {
  const sel = $('#catSelect');
  sel.innerHTML = '';
  Object.entries(state.categories).forEach(([id, c]) => {
    const o = document.createElement('div');
    o.className = 'cat-option';
    o.dataset.id = id;
    o.innerHTML = `<span class="sw" style="background:${c.color}"></span>${escapeHtml(c.name)}`;
    o.addEventListener('click', () => {
      $$('.cat-option', sel).forEach(x => x.classList.remove('active'));
      o.classList.add('active');
      sel.dataset.chosen = id;
    });
    sel.appendChild(o);
  });
  $$('.cat-option', sel)[0]?.classList.add('active');
  sel.dataset.chosen = Object.keys(state.categories)[0] || '';
}
function renderCatLegend() {
  const card = $('.profile-main .card');
  let old = $('#catLegend');
  if (old) old.remove();
  const div = document.createElement('div');
  div.id = 'catLegend';
  div.className = 'cat-legend';
  Object.entries(state.categories).forEach(([id, c]) => {
    const it = document.createElement('div');
    it.className = 'cat-item';
    it.innerHTML = `<span class="sw" style="background:${c.color}"></span>${escapeHtml(c.name)}`;
    div.appendChild(it);
  });
  card.insertBefore(div, $('#heatmap'));
}

// ---------- Тепловая карта ----------
function buildHeatmap(year) {
  $('#heatmap').innerHTML = '';
  const container = $('#heatmap');
  const start = new Date(year, 0, 1);
  const end = new Date(year, 11, 31);
  // округление до воскресенья (колонки недель)
  const firstDow = start.getDay(); // 0 = Вс
  const startCol = new Date(start);
  startCol.setDate(start.getDate() - firstDow);
  const endDow = end.getDay();
  const endCol = new Date(end);
  if (endDow !== 6) endCol.setDate(end.getDate() + (6 - endDow));

  const dayIndex = new Map();
  const d = new Date(startCol);
  const cols = [];
  while (d <= endCol) {
    const wk = [];
    for (let i = 0; i < 7; i++) {
      const k = dayKey(d);
      dayIndex.set(k, { w: cols.length, r: i, d: d.getDate() });
      wk.push({ k, date: new Date(d) });
      d.setDate(d.getDate() + 1);
    }
    cols.push(wk);
  }

  const byDay = new Map();
  state.progress.forEach(p => {
    const k = dayKey(p.date);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(p);
    if (!dayIndex.has(k) && new Date(p.date).getFullYear() === year) {
      // добавим если в вычисленном диапазоне
    }
  });

  // карточка дня
  function dayCell(date) {
    const k = dayKey(date);
    const items = byDay.get(k);
    const el = document.createElement('div');
    el.className = 'heatmap-day day-empty';
    if (items && items.length) {
      const cat = state.categories[items[0].category];
      el.style.background = cat ? cat.color : '#3fb950';
      el.style.opacity = Math.min(1, 0.35 + items.length * 0.45);
      el.dataset.active = '1';
    }
    el.dataset.k = k;
    el.addEventListener('mouseenter', ev => showHeatTip(ev, items || [], date));
    el.addEventListener('mousemove', ev => moveHeatTip(ev));
    el.addEventListener('mouseleave', hideHeatTip);
    el.addEventListener('click', () => openDetail(items || []));
    return el;
  }

  const grid = document.createElement('div');
  grid.className = 'heatmap-grid';
  // каждый месяц строится ровно по своим дням
  for (let m = 0; m < 12; m++) {
    const first = new Date(year, m, 1);
    const lastDay = new Date(year, m + 1, 0).getDate();
    const monthBlock = document.createElement('div');
    monthBlock.className = 'heatmap-month';
    const label = document.createElement('div');
    label.className = 'month-label';
    label.textContent = first.toLocaleDateString('ru-RU', { month: 'short' });
    monthBlock.appendChild(label);
    const colsWrap = document.createElement('div');
    colsWrap.className = 'heatmap-monthcols';
    // недели, пересекающие месяц, начиная с воскресенья недели 1-го числа
    const firstDow = first.getDay();
    const weekStart = new Date(first);
    weekStart.setDate(first.getDate() - firstDow);
    const cur = new Date(weekStart);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);
    while (cur.getTime() <= new Date(year, m, lastDay).getTime()) {
      const colDiv = document.createElement('div');
      colDiv.className = 'heatmap-col';
      for (let i = 0; i < 7; i++) {
        const d = new Date(cur);
        if (d.getFullYear() === year && d.getMonth() === m) {
          colDiv.appendChild(dayCell(d));
        }
        cur.setDate(cur.getDate() + 1);
      }
      colsWrap.appendChild(colDiv);
    }
    monthBlock.appendChild(colsWrap);
    grid.appendChild(monthBlock);
  }
  container.appendChild(grid);
}
const tip = (() => {
  const el = document.createElement('div');
  el.className = 'heat-tip';
  el.style.display = 'none';
  document.body.appendChild(el);
  return el;
})();
function showHeatTip(ev, items, onDate) {
  if (!items || !items.length) { hideHeatTip(); return; }
  tip.innerHTML = '';
  const dateRow = document.createElement('div');
  dateRow.className = 'tt-date';
  dateRow.textContent = onDate ? fmtShort(onDate) : '';
  tip.appendChild(dateRow);
  // группы по категориям
  const byCat = new Map();
  items.forEach(p => {
    const k = p.category || '';
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k).push(p);
  });
  if (byCat.size === 1) {
    const only = items[0];
    const cat = state.categories[only.category];
    const row = document.createElement('div');
    row.className = 'tt-cat';
    row.innerHTML = `<span class="sw" style="background:${cat ? cat.color : '#3fb950'}"></span>${escapeHtml(cat ? cat.name : 'Без категории')}`;
    tip.appendChild(row);
    const body = document.createElement('div');
    body.className = 'tt-body';
    body.textContent = items.map(x => stripHtml(x.text)).join(' · ');
    tip.appendChild(body);
  } else {
    const head = document.createElement('div');
    head.className = 'tt-cat';
    head.textContent = items.length + ' записей по ' + byCat.size + ' категориям:';
    tip.appendChild(head);
    const list = document.createElement('div');
    list.className = 'tt-body';
    [...byCat.entries()].forEach(([k, listItems]) => {
      const cat = state.categories[k];
      const li = document.createElement('div');
      li.className = 'tt-catrow';
      li.innerHTML = `<span class="sw" style="background:${cat ? cat.color : '#3fb950'}"></span><span>${escapeHtml(cat ? cat.name : 'Без категории')}</span><span class="tt-count">${listItems.length}</span>`;
      list.appendChild(li);
    });
    tip.appendChild(list);
  }
  tip.style.display = 'block';
  positionTip(ev);
}
function moveHeatTip(ev) { positionTip(ev); }
function positionTip(ev) {
  tip.style.left = clamp(ev.clientX + 12, 8, window.innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = clamp(ev.clientY + 14, 8, window.innerHeight - tip.offsetHeight - 8) + 'px';
}
function hideHeatTip() { tip.style.display = 'none'; }

// ---------- Детали записи ----------
function renderSingleDetail(p) {
  const cat = state.categories[p.category];
  const chip = $('#detailChip');
  chip.style.background = (cat ? cat.color : '#3fb950') + '22';
  chip.innerHTML = `<span style="width:10px;height:10px;border-radius:3px;background:${cat ? cat.color : '#3fb950'};display:inline-block"></span> ${escapeHtml(cat ? cat.name : 'Без категории')}`;
  $('#detailDate').textContent = fmtShort(p.date) + ' · ' + fmtShort(p.date);
  const body = $('#detailBody');
  body.innerHTML = '';
  const content = document.createElement('div');
  content.innerHTML = p.rendered || escapeHtml(p.text || '');
  content.style.cssText = 'margin-bottom:14px';
  body.appendChild(content);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const editBtn = document.createElement('button');
  editBtn.className = 'ghost-btn';
  editBtn.textContent = 'Редактировать';
  editBtn.style.width = 'auto';
  editBtn.addEventListener('click', () => openEditProgress(p.id));
  const delBtn = document.createElement('button');
  delBtn.className = 'ghost-btn';
  delBtn.textContent = 'Удалить';
  delBtn.style.width = 'auto';
  delBtn.style.color = '#f03e3e';
  delBtn.style.borderColor = 'rgba(240,62,62,0.4)';
  delBtn.addEventListener('click', () => {
    deleteProgress(p.id);
    $('#detailModal').classList.add('hidden');
  });
  actions.appendChild(editBtn);
  actions.appendChild(delBtn);
  body.appendChild(actions);
  $('#detailModal').classList.remove('hidden');
}
function openDetail(items) {
  if (!items || !items.length) return;
  const first = items[0];
  if (items.length === 1) { renderSingleDetail(first); return; }
  const chip = $('#detailChip');
  chip.innerHTML = `<span style="width:10px;height:10px;border-radius:3px;background:#8b949e;display:inline-block"></span> ${fmtShort(first.date)}`;
  chip.style.background = '#21262d';
  $('#detailDate').textContent = items.length + ' записей за ' + fmtShort(first.date);
  const body = $('#detailBody');
  body.innerHTML = '';
  items.forEach(p => {
    const cat = state.categories[p.category];
    const row = document.createElement('div');
    row.className = 'detail-prog-row';
    row.innerHTML = `<span class="sw" style="background:${cat ? cat.color : '#3fb950'}"></span><div class="detail-prog-main"><div class="detail-prog-title">${escapeHtml(stripHtml(p.text) || '(без описания)')}</div><div class="detail-prog-cat">${escapeHtml(cat ? cat.name : 'Без категории')}</div></div>`;
    row.addEventListener('click', () => renderSingleDetail(p));
    body.appendChild(row);
  });
  $('#detailModal').classList.remove('hidden');
}
let editProgressId = null;
function openEditProgress(id) {
  editProgressId = id;
  const p = state.progress.find(x => x.id === id);
  if (!p) return;
  openAddModal();
  $('#addModalTitle').textContent = 'Редактировать прогресс';
  $('#confirmAdd').textContent = 'Сохранить';
  // выбрать категорию
  $$('.cat-option', $('#catSelect')).forEach(o => {
    if (o.dataset.id === p.category) { o.classList.add('active'); $('#catSelect').dataset.chosen = p.category; }
  });
  $('#editor').innerHTML = p.rendered || escapeHtml(p.text || '');
}
function resetAddModal() {
  editProgressId = null;
  $('#addModalTitle').textContent = 'Новый прогресс';
  $('#confirmAdd').textContent = 'Сохранить';
}

// ---------- Недавняя активность ----------
function renderRecent() {
  const list = $('#recentList');
  const empty = $('#recentEmpty');
  const items = state.progress.slice(0, 15);
  list.innerHTML = '';
  if (!items.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  items.forEach(p => {
    const cat = state.categories[p.category];
    const row = document.createElement('div');
    row.className = 'recent-item';
    const title = stripHtml(p.text) || '(без описания)';
    row.innerHTML =
      `<span class="recent-dot" style="background:${cat ? cat.color : '#3fb950'}"></span>` +
      `<div class="recent-body"><div class="recent-title"></div><div class="recent-cat">${escapeHtml(cat ? cat.name : 'Без категории')}</div></div>` +
      `<span class="recent-date">${fmtShort(p.date)}</span>` +
      `<button class="recent-del" title="Удалить">Удалить</button>`;
    row.querySelector('.recent-title').textContent = title;
    row.querySelector('.recent-body').addEventListener('click', () => openDetail([p]));
    row.querySelector('.recent-del').addEventListener('click', e => {
      e.stopPropagation();
      deleteProgress(p.id);
    });
    list.appendChild(row);
  });
}

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'API error');
  return res.json();
}
async function loadAll() {
  const [g, s, c, p] = await Promise.all([
    api('graph'), api('settings'), api('categories'), api('progress')
  ]);
  state.graph = g; state.settings = s; state.categories = c; state.progress = p;
}
function saveGraph() {
  api('graph', { method: 'PUT', body: JSON.stringify(state.graph) })
    .catch(e => console.error('save graph', e));
}
async function addProgress(item) {
  const p = await api('progress', { method: 'POST', body: JSON.stringify(item) });
  state.progress.unshift(p);
  refreshStats();
}
async function deleteProgress(id) {
  state.progress = state.progress.filter(x => x.id !== id);
  await api('progress/' + id, { method: 'DELETE' }).catch(() => {});
  refreshStats();
}
async function updateProgress(id, item) {
  const p = await api('progress/' + id, { method: 'PUT', body: JSON.stringify(item) });
  const idx = state.progress.findIndex(x => x.id === id);
  if (idx >= 0) state.progress[idx] = p;
  refreshStats();
}

// ---------- Редактор добавления прогресса ----------
const editor = $('#editor');
function execCmd(cmd) {
  editor.focus();
  document.execCommand(cmd, false, null);
}
function toolbarCmd(cmd) {
  if (cmd === 'image') {
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.onchange = () => {
      if (file.files[0]) {
        const fr = new FileReader();
        fr.onload = () => insertImageData(fr.result);
        fr.readAsDataURL(file.files[0]);
      }
    };
    file.click();
    return;
  }
  if (cmd === 'link') {
    const url = prompt('Введите ссылку (https://…)');
    if (url) { editor.focus(); document.execCommand('createLink', false, url.trim()); }
    return;
  }
  document.execCommand(cmd, false, null);
}
function insertImageData(dataUrl) {
  editor.focus();
  document.execCommand('insertImage', false, dataUrl);
}
// Ctrl+V с картинкой в клипбуфе
editor.addEventListener('paste', e => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const it of items) {
    if (it.type.indexOf('image') === 0) {
      e.preventDefault();
      const file = it.getAsFile();
      const fr = new FileReader();
      fr.onload = () => insertImageData(fr.result);
      fr.readAsDataURL(file);
      return;
    }
  }
});
$('#editor').addEventListener('keyup', e => { e.stopPropagation(); });
Object.assign(window, { execCmd, toolbarCmd });

// ---------- Профиль: год ----------
let selectedYear;
function refreshStats() {
  const byDay = new Map();
  state.progress.forEach(p => {
    const k = dayKey(p.date);
    byDay.set(k, (byDay.get(k) || []).concat([p]));
  });
  const days = byDay.size;
  let streak = 0, maxStreak = 0;
  const sorted = Array.from(byDay.keys()).sort();
  const set = new Set(sorted);
  // простая серия по календарным дням
  const dateOf = k => new Date(k);
  const dayMs = 86400000;
  let prev = null;
  sorted.forEach(k => {
    const cur = new Date(k).getTime();
    if (prev !== null && cur - prev === dayMs) streak++;
    else streak = 1;
    maxStreak = Math.max(maxStreak, streak);
    prev = cur;
  });
  $('#statDays').textContent = days;
  $('#statStreak').textContent = maxStreak;
  $('#totalActiveDays').textContent = days;
  $('#totalActivities').textContent = state.progress.length;
  $('#cardTitle').textContent = `${days} записей в году ${selectedYear}`;
  $('#yearRange').textContent = `${selectedYear}, итог: ${days} активных дней, макс. серия ${maxStreak}`;
  // наполнить селект годов
  const years = new Set();
  state.progress.forEach(p => years.add(new Date(p.date).getFullYear()));
  years.add(new Date().getFullYear());
  const sel = $('#yearSelect');
  const current = sel.value || selectedYear;
  sel.innerHTML = '';
  [...years].sort((a, b) => b - a).forEach(y => {
    const o = document.createElement('option');
    o.value = y; o.textContent = y;
    sel.appendChild(o);
  });
  if (current) sel.value = String(current);
  selectedYear = parseInt(sel.value || String(new Date().getFullYear()), 10);
  buildHeatmap(selectedYear);
  renderRecent();
}

// ---------- Взаимодействие полотна ----------
let dragState = null;
let resizeState = null;
let panState = null;
let selState = null;
let connectState = null;
let selectedEdgeIds = new Set();
const canvasView = $('#canvasView');

function editNodeText(id) {
  const el = $(`[data-id="${id}"]`);
  const t = el && el.querySelector('.node-text');
  const b = state.graph.blocks[id];
  if (!el || !t || !b) return;
  el.contentEditable = 'true';
  el.classList.add('feedback');
  t.focus();
  document.execCommand('selectAll');
  const commit = () => {
    el.removeEventListener('blur', commit);
    el.contentEditable = 'false';
    el.classList.remove('feedback');
    b.text = t.textContent;
    saveGraph();
  };
  el.addEventListener('blur', commit, { once: true });
  t.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
  });
}
let connState = null;
function startConn(sourceId) {
  connState = { source: sourceId };
  $('#zoomHint').textContent = 'Отпустите на другом блоке, чтобы соединить';
}
function clientToSvg(ev) {
  const svg = $('#svgEdges');
  const ctm = svg.getScreenCTM();
  if (!ctm) return screenToWorld(ev.clientX, ev.clientY);
  const pt = svg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const p = pt.matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}
function updateTempEdge(ev) {
  const svg = $('#svgEdges');
  let line = svg.querySelector('#tempEdge');
  if (!line) {
    line = document.createElementNS('http://www.w3.org/2000/svg','line');
    line.id = 'tempEdge';
    line.setAttribute('stroke','#8892a0'); line.setAttribute('stroke-width','2');
    line.setAttribute('stroke-dasharray','5,3'); line.dataset.temp='1';
    svg.appendChild(line);
  }
  const src = state.graph.blocks[connState.source];
  const dst = clientToSvg(ev);
  line.setAttribute('x1', src.x + src.w/2);
  line.setAttribute('y1', src.y + src.h/2);
  line.setAttribute('x2', dst.x);
  line.setAttribute('y2', dst.y);
}
function clearTempEdge() {
  const line = $('#svgEdges').querySelector('#tempEdge');
  if (line) line.remove();
}
function finishConn(targetId) {
  if (connState) {
    const source = connState.source;
    if (targetId && targetId !== source && state.graph.blocks[source] && state.graph.blocks[targetId]) {
      const exists = state.graph.edges.some(e => e.source === source && e.target === targetId);
      if (!exists) state.graph.edges.push({ id: 'e'+Date.now().toString(36)+Math.random().toString(36).slice(2,6), source, target: targetId, category: '' });
      saveGraph();
      renderEdges();
    }
  }
  connState = null;
  clearTempEdge();
  $('#zoomHint').textContent = 'Колесо — масштаб · Пробел — панорамирование · Delete — удалить';
}

function createNode(x, y) {
  const id = uid();
  state.graph.blocks[id] = {
    id, x, y, w: 150, h: 60, text: 'Новый блок', category: '', z: Date.now()
  };
  saveGraph();
  renderNodes(); renderEdges();
  requestAnimationFrame(() => {
    const el = $(`[data-id="${id}"]`);
    const t = el && el.querySelector('.node-text');
    if (el && t) {
      el.contentEditable = 'true';
      el.classList.add('feedback');
      t.focus();
      document.execCommand('selectAll');
      t.addEventListener('blur', () => {
        el.contentEditable = 'false';
        el.classList.remove('feedback');
        state.graph.blocks[id].text = t.textContent;
        saveGraph();
      }, { once: true });
    }
  });
  return id;
}

function selectOnly(id) {
  selectedEdgeIds.clear();
  Object.values(state.graph.blocks).forEach(b => b.selected = (b.id === id));
  renderNodes(); renderEdges();
}
function selectEdge(id, additive) {
  if (additive) {
    if (selectedEdgeIds.has(id)) selectedEdgeIds.delete(id); else selectedEdgeIds.add(id);
  } else {
    selectedEdgeIds.clear();
    selectedEdgeIds.add(id);
  }
  Object.values(state.graph.blocks).forEach(b => b.selected = false);
  renderNodes(); renderEdges();
}
function deleteSelected() {
  let changed = false;
  if (selectedEdgeIds.size) {
    const ids = new Set(selectedEdgeIds);
    state.graph.edges = state.graph.edges.filter(e => !ids.has(e.id));
    selectedEdgeIds.clear();
    changed = true;
  }
  Object.values(state.graph.blocks).forEach(b => {
    if (b.selected) {
      delete state.graph.blocks[b.id];
      state.graph.edges = state.graph.edges.filter(e => e.source !== b.id && e.target !== b.id);
      changed = true;
    }
  });
  if (!changed) return;
  saveGraph();
  renderNodes(); renderEdges();
}
function deleteEdge(id) {
  state.graph.edges = state.graph.edges.filter(e => e.id !== id);
  saveGraph();
  renderNodes(); renderEdges();
}

function onMouseDown(ev) {
  const target = ev.target;

  // панорамирование средней (1) или правой (2) кнопкой — из любой точки полотна
  if (ev.button === 1 || ev.button === 2) {
    ev.preventDefault();
    panState = { startX: ev.clientX, startY: ev.clientY, ox: cam.x, oy: cam.y };
    return;
  }
  if (ev.button !== 0) return;

  const edgeEl = target.closest ? target.closest('.edge-hit, .edge-line') : null;
  if (edgeEl && edgeEl.dataset.edgeId) {
    ev.preventDefault();
    selectEdge(edgeEl.dataset.edgeId, ev.shiftKey || ev.ctrlKey || ev.metaKey);
    return;
  }

  if (target.classList.contains('cat-chip')) {
    ev.preventDefault();
    openCategoryPicker(ev, target.closest('.node').dataset.id);
    return;
  }
  if (target.classList.contains('conn-handle')) {
    ev.preventDefault();
    selectOnly(null);
    startConn(target.closest('.node').dataset.id);
    return;
  }
  if (target.classList.contains('resize-handle')) {
    ev.preventDefault();
    const id = target.closest('.node').dataset.id;
    selectOnly(id);
    const b = state.graph.blocks[id];
    if (b) resizeState = { id, startW: b.w, startH: b.h, startX: ev.clientX, startY: ev.clientY, moved: false };
    return;
  }
  const nodeEl = target.closest('.node');
  if (nodeEl) {
    ev.preventDefault();
    const id = nodeEl.dataset.id;
    if (connectState) {
      connectTo(id);
      return;
    }
    selectOnly(id);
    const b = state.graph.blocks[id];
    const w = screenToWorld(ev.clientX, ev.clientY);
    dragState = { id, offX: w.x - b.x, offY: w.y - b.y, moved: false };
    return;
  }
  // фон, левая кнопка — рамка выделения (без панорамирования)
  selectOnly(null);
  selState = { sx: ev.clientX, sy: ev.clientY };
}

function onMouseMove(ev) {
  if (connState) {
    updateTempEdge(ev);
  } else if (resizeState) {
    const b = state.graph.blocks[resizeState.id];
    if (!b) return;
    const dx = (ev.clientX - resizeState.startX) / cam.scale;
    const dy = (ev.clientY - resizeState.startY) / cam.scale;
    b.w = Math.max(NODE_MIN_W, Math.round((resizeState.startW + dx) * 10) / 10);
    b.h = Math.max(NODE_MIN_H, Math.round((resizeState.startH + dy) * 10) / 10);
    resizeState.moved = true;
    const el = $('#blocksLayer').querySelector(`[data-id="${resizeState.id}"]`);
    if (el) {
      el.style.width = b.w + 'px';
      el.style.height = b.h + 'px';
      el.style.fontSize = nodeFontSize(b) + 'px';
    }
    renderEdges();
    growWorld(b);
  } else if (dragState) {
    const b = state.graph.blocks[dragState.id];
    if (!b) return;
    const w = screenToWorld(ev.clientX, ev.clientY);
    b.x = Math.round((w.x - dragState.offX) * 10) / 10;
    b.y = Math.round((w.y - dragState.offY) * 10) / 10;
    dragState.moved = true;
    renderSingle(idRef(dragState.id)); renderEdges();
    // расширить мир при необходимости
    growWorld(b);
  } else if (panState) {
    cam.x = panState.ox + (ev.clientX - panState.startX);
    cam.y = panState.oy + (ev.clientY - panState.startY);
    cssWorld(); drawGrid();
  } else if (selState) {
    const s = $('#selBox');
    const srect = canvasView.getBoundingClientRect();
    const px1 = selState.sx - srect.left, py1 = selState.sy - srect.top;
    const px2 = ev.clientX - srect.left, py2 = ev.clientY - srect.top;
    const sx = Math.min(px1, px2), sy = Math.min(py1, py2);
    const ww = Math.abs(px2 - px1), wh = Math.abs(py2 - py1);
    s.style.display = 'block';
    s.style.left = sx + 'px'; s.style.top = sy + 'px';
    s.style.width = ww + 'px'; s.style.height = wh + 'px';
  }
}
let idRef = id => id;
function renderSingle(id) {
  const layer = $('#blocksLayer');
  const el = layer.querySelector(`[data-id="${id}"]`);
  const b = state.graph.blocks[id];
  if (el && b) {
    el.style.left = b.x + 'px';
    el.style.top = b.y + 'px';
    el.style.width = b.w + 'px';
    el.style.height = b.h + 'px';
    el.style.fontSize = nodeFontSize(b) + 'px';
    const t = el.querySelector('.node-text');
    if (t && !el.isContentEditable) t.textContent = b.text;
  } else renderNodes();
}
function growWorld(b) {
  const needW = b.x + b.w + 500, needH = b.y + b.h + 500;
  if (needW > world.scrollWidth || needH > world.scrollHeight) {
    const nw = Math.max(world.scrollWidth, needW);
    const nh = Math.max(world.scrollHeight, needH);
    world.style.width = nw + 'px';
    world.style.height = nh + 'px';
    renderEdges();
  }
}
let didPan = false;
function onMouseUp(ev) {
  if (connState) {
    const nodeEl = ev.target.closest ? ev.target.closest('.node') : null;
    finishConn(nodeEl ? nodeEl.dataset.id : null);
  }
  if (resizeState) {
    if (resizeState.moved) saveGraph();
    resizeState = null;
  }
  if (dragState) {
    if (dragState.moved) saveGraph();
    dragState = null;
  }
  if (panState) { panState = null; }
  if (selState) {
    const s = $('#selBox');
    s.style.display = 'none';
    const x1 = selState.sx, y1 = selState.sy, x2 = ev.clientX, y2 = ev.clientY;
    selState = null;
    const a = screenToWorld(Math.min(x1, x2), Math.min(y1, y2));
    const b = screenToWorld(Math.max(x1, x2), Math.max(y1, y2));
    Object.values(state.graph.blocks).forEach(bl => {
      const hit = bl.x < b.x && bl.x + bl.w > a.x && bl.y < b.y && bl.y + bl.h > a.y;
      bl.selected = hit;
    });
    selectedEdgeIds.clear();
    state.graph.edges.forEach(e => {
      const bk = state.graph.blocks[e.source], tk = state.graph.blocks[e.target];
      if (!bk || !tk) return;
      const sx = bk.x + bk.w / 2, sy = bk.y + bk.h / 2;
      const tx = tk.x + tk.w / 2, ty = tk.y + tk.h / 2;
      const dx = tx - sx, dy = ty - sy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const sIn = rectEdgePoint(sx, sy, bk.w, bk.h, ux, uy);
      const tIn = rectEdgePoint(tx, ty, tk.w, tk.h, -ux, -uy);
      if (segRectIntersect(sIn.x, sIn.y, tIn.x, tIn.y, a.x, a.y, b.x, b.y)) selectedEdgeIds.add(e.id);
    });
    renderNodes(); renderEdges();
  }
}

function onWheel(ev) {
  ev.preventDefault();
  const rect = canvasView.getBoundingClientRect();
  const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
  const delta = ev.deltaY > 0 ? 0.9 : 1.1;
  const ns = clamp(cam.scale * delta, cam.min, cam.max);
  const k = ns / cam.scale;
  // zoom к курсору
  cam.x = mx - (mx - cam.x) * k;
  cam.y = my - (my - cam.y) * k;
  cam.scale = ns;
  cssWorld(); drawGrid();
}

// Connect mode
function toggleConnect() {
  connectState = connectState ? null : {};
  $('#toolConnect').classList.toggle('active', !!connectState);
  if (connectState) $('#zoomHint').textContent = 'Кликните блок-источник, затем блок-назначение';
  else $('#zoomHint').textContent = 'Колесо — масштаб · Пробел — панорамирование · Delete — удалить';
}
function connectTo(id) {
  if (!connectState.source) {
    connectState.source = id;
    // подсветка источника
    return;
  }
  if (connectState.source === id) { connectState = null; $('#toolConnect').classList.remove('active'); return; }
  const source = connectState.source;
  const target = id;
  const exists = state.graph.edges.some(e => e.source === source && e.target === target);
  if (!exists) {
    state.graph.edges.push({
      id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      source, target, category: ''
    });
    saveGraph();
  }
  connectState = null;
  $('#toolConnect').classList.remove('active');
  renderNodes(); renderEdges();
}

// ---------- Инициализация полотна ----------
function initCanvas() {
  // начальная демо-структура, если пусто
  const keys = Object.keys(state.graph.blocks);
  const el = $('#blocksLayer');

  cssWorld(); drawGrid();
  renderNodes(); renderEdges();

  // события
  canvasView.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  canvasView.addEventListener('wheel', onWheel, { passive: false });
  canvasView.addEventListener('contextmenu', e => e.preventDefault());

  $('#toolAdd').addEventListener('click', () => {
    const vp = { x: (canvasView.clientWidth / 2 - cam.x) / cam.scale, y: (canvasView.clientHeight / 2 - cam.y) / cam.scale };
    createNode(vp.x - 75, vp.y - 30);
  });
  $('#toolConnect').addEventListener('click', toggleConnect);
  $('#toolDelete').addEventListener('click', () => {
    if (connectState) { connectState = null; $('#toolConnect').classList.remove('active'); }
    else deleteSelected();
  });

  // горячие клавиши
  window.addEventListener('keydown', e => {
    if (e.target.isContentEditable || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.code === 'KeyN') { $('#toolAdd').click(); e.preventDefault(); }
    else if (e.code === 'KeyC') { toggleConnect(); e.preventDefault(); }
    else if (e.code === 'Delete' || e.code === 'Backspace') { deleteSelected(); e.preventDefault(); }
    else if (e.code === 'Space') { e.preventDefault(); }
  });

  // скрыть сайдбар категорий при клике вне
  document.addEventListener('click', e => {
    if (!e.target.closest('#catBar') && !e.target.classList.contains('cat-chip')) {
      closeCategoryPicker();
    }
    if (e.target.classList.contains('modal-back')) {
      e.target.closest('.modal').classList.add('hidden');
    }
    if (e.target.dataset.close) {
      $('#' + e.target.dataset.close + 'Modal')?.classList.add('hidden');
    }
  });
  $('#catBarClose').addEventListener('click', e => { e.stopPropagation(); closeCategoryPicker(); });
  $('#addCategoryBtn').addEventListener('click', e => { e.stopPropagation(); addCategory(); });
  $('#catbarNone').addEventListener('click', e => { e.stopPropagation(); assignCategory(''); });
  $('#catAddOk').addEventListener('click', e => { e.stopPropagation(); confirmCatAdd(); });
  $('#catAddCancel').addEventListener('click', e => { e.stopPropagation(); closeCatAddModal(); });
  $('#catAddName').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); confirmCatAdd(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeCatAddModal(); }
  });

  // перезапись кликов по полотну для пустого фона
  canvasView.addEventListener('dblclick', e => {
    const nodeEl = e.target.closest('.node');
    if (nodeEl && !e.target.classList.contains('cat-chip')) {
      editNodeText(nodeEl.dataset.id);
    } else if (!nodeEl) {
      const w = screenToWorld(e.clientX, e.clientY);
      createNode(w.x - 75, w.y - 30);
    }
  });

  // рендер фона при ресайзе
  window.addEventListener('resize', drawGrid);
  requestAnimationFrame(drawGrid);
  setTimeout(drawGrid, 150);
}

// ---------- Навигация по видам ----------
function showView(v) {
  state.view = v;
  $('#canvasView').classList.toggle('hidden', v !== 'canvas');
  $('#profileView').classList.toggle('hidden', v !== 'profile');
  $('#tools').classList.toggle('hidden', v !== 'canvas');
  $('#canvasView').classList.toggle('full', v !== 'canvas');
  if (v === 'canvas') { cssWorld(); drawGrid(); }
  if (v === 'profile') { refreshStats(); renderCatManager(); }
}
$('#avatarBtn').addEventListener('click', () => showView('profile'));
$('#avatarBtn').title = 'Профиль и прогресс';
$('#backBtn').addEventListener('click', () => showView('canvas'));

// ---------- Модалка добавления прогресса ----------
$('#addProgressBtn').addEventListener('click', openAddModal);
$('#confirmAdd').addEventListener('click', submitProgress);
$('#cancelAdd').addEventListener('click', closeAddModal);
$('#editor').nextElementSibling; // noop

function openAddModal() {
  resetAddModal();
  renderCatSelect();
  $('#editor').innerHTML = '';
  $('#addModal').classList.remove('hidden');
  setTimeout(() => $('#editor').focus(), 50);
}
function closeAddModal() { $('#addModal').classList.add('hidden'); }
function submitProgress() {
  const cat = $('#catSelect').dataset.chosen || Object.keys(state.categories)[0] || '';
  if (!$('#editor').innerText.trim() && !$('#editor').querySelector('img')) {
    alert('Опишите, что было сделано');
    return;
  }
  if (editProgressId) {
    const existing = state.progress.find(x => x.id === editProgressId);
    const item = {
      category: cat,
      text: $('#editor').innerText.trim(),
      rendered: $('#editor').innerHTML
    };
    updateProgress(editProgressId, item).then(() => {
      closeAddModal();
      resetAddModal();
      const p = state.progress.find(x => x.id === editProgressId);
      if (p) renderSingleDetail(p);
    });
  } else {
    const item = {
      date: new Date().toISOString(),
      category: cat,
      text: $('#editor').innerText.trim(),
      rendered: $('#editor').innerHTML
    };
    addProgress(item).then(() => closeAddModal());
  }
}

// ---------- Аватар ----------
$('#profileAvatar').addEventListener('click', () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const f = input.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      state.settings.avatar = fr.result;
      renderAvatar();
      api('settings', { method: 'PUT', body: JSON.stringify(state.settings) }).catch(e => console.error(e));
    };
    fr.readAsDataURL(f);
  };
  input.click();
});

// ---------- Инструменты полотна: привязка -------------
if (typeof window.toolbarInit === 'undefined') {
  document.querySelectorAll('.tb-btn').forEach(btn => {
    btn.addEventListener('click', () => toolbarCmd(btn.dataset.cmd));
  });
}

// ---------- ESC закрывает модалки ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    $('#addModal').classList.add('hidden');
    $('#detailModal').classList.add('hidden');
    $('#catAddModal').classList.add('hidden');
    closeCategoryPicker();
  }
});

// ---------- main ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function hexA(hex, a) {
  const h = String(hex).replace('#', '');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return hex;
  return `rgba(${r},${g},${b},${a})`;
}

(async function main() {
  try {
    await loadAll();
  } catch (e) {
    console.error('load failed', e);
    alert('Не удалось загрузить данные. Убедитесь, что сервер goldtrack запущен.');
  }
  renderAvatar();
  renderCategoryUI();
  initCanvas();
  renderNodes(); renderEdges();
  // демо-наполнение при первом запуске
  selectedYear = new Date().getFullYear();
  // показать канвас
  showView('canvas');
})();