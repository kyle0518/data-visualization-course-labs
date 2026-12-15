import {HISTOGRAMS, MAX_BYTES, VIEWS, orderedRange, parseRows, pointEncoding, selectRows, summarize} from './model.mjs';

const d3 = window.d3;
const $ = id => document.getElementById(id);
const integer = new Intl.NumberFormat('zh-TW');
const mean = new Intl.NumberFormat('zh-TW', {maximumFractionDigits: 1});
const teamsAt = new Map([['西岸組', {x: 49, y: 63}], ['中央組', {x: 149, y: 37}], ['東岸組', {x: 255, y: 61}]]);
const symbols = {pts: d3?.symbolCircle, reb: d3?.symbolSquare, ast: d3?.symbolTriangle};
const state = {mode: 'embedding', position: '', team: '', scatter: null, ranges: {}};
const histogramViews = new Map();
let sample = [], data = [], custom = false, detail = null, profiles = new Map(), scatterView;
let scatterInputs = {};

function updateInput(input, value) {
  input.value = value === undefined ? '' : String(Number(value.toFixed(4)));
}

function inputPair(host, label, labelPrefix) {
  const pair = ['下限', '上限'].map((endpoint, i) => {
    const field = document.createElement('label');
    field.textContent = label + ' ' + endpoint;
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.setAttribute('aria-label', labelPrefix + endpoint);
    if (i === 0) input.placeholder = '最小值';
    else input.placeholder = '最大值';
    field.append(input);
    host.append(field);
    return input;
  });
  return pair;
}

function boundsOf(inputs) {
  if (inputs.some(input => !input.value.trim() || !input.validity.valid)) throw Error('請填入有效的最小值和最大值。');
  return orderedRange(...inputs.map(input => Number(input.value)));
}

function explainMode() {
  $('mode-note').textContent = state.mode === 'embedding'
    ? '沿用原作的降維視圖概念；預設使用事先填寫的示意座標，不在瀏覽器訓練 UMAP。'
    : '橫軸是身高、縱軸是場均得分。範例：身高 190–205 cm 且得分 17–23，可選到三位球員。';
}

function domain(key) {
  const [a, b] = d3.extent(data, row => row[key]);
  const pad = (b - a) * .07 || Math.max(.5, Math.abs(a) * .05);
  return [a - pad, b + pad];
}

function changeScatterInputs() {
  const {xLabel, yLabel} = VIEWS[state.mode];
  $('scatter-fields').replaceChildren();
  scatterInputs = {
    x: inputPair($('scatter-fields'), xLabel, 'X 軸'),
    y: inputPair($('scatter-fields'), yLabel, 'Y 軸'),
  };
  $('box-error').hidden = true;
}

function syncScatterInputs() {
  for (const axis of ['x', 'y']) {
    scatterInputs[axis]?.forEach((input, i) => updateInput(input, state.scatter?.[axis][i]));
  }
}

function createScatter() {
  const view = VIEWS[state.mode], w = 574, h = 332;
  const svg = d3.select('#scatter');
  svg.selectAll('g').remove();
  const scene = svg.append('g').attr('transform', 'translate(62,18)');
  const x = d3.scaleLinear().domain(domain(view.x)).nice(6).range([0, w]);
  const y = d3.scaleLinear().domain(domain(view.y)).nice(6).range([h, 0]);
  scene.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(''));
  scene.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + h + ')')
    .call(d3.axisBottom(x).ticks(6));
  scene.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(5));
  scene.append('text').attr('class', 'axis-label').attr('text-anchor', 'middle')
    .attr('x', w / 2).attr('y', h + 54).text(view.xLabel);
  scene.append('text').attr('class', 'axis-label').attr('text-anchor', 'middle')
    .attr('transform', 'translate(-46,' + h / 2 + ') rotate(-90)').text(view.yLabel);
  const brush = d3.brush().extent([[0, 0], [w, h]]).on('brush end', () => {
    if (!d3.event.sourceEvent) return;
    const selection = d3.event.selection;
    state.scatter = selection ? {
      x: orderedRange(x.invert(selection[0][0]), x.invert(selection[1][0])),
      y: orderedRange(y.invert(selection[0][1]), y.invert(selection[1][1])),
    } : null;
    $('box-error').hidden = true;
    syncScatterInputs();
    update();
  });
  const brushLayer = scene.append('g').attr('class', 'scatter-brush').call(brush);
  const marks = scene.append('g').attr('class', 'point-layer');
  const circles = marks.selectAll('path').data(data, row => row.id).enter().append('path')
    .attr('class', row => 'point ' + profiles.get(row.id).dominant)
    .attr('data-player', row => row.id)
    .attr('transform', row => 'translate(' + x(row[view.x]) + ',' + y(row[view.y]) + ')')
    .attr('d', row => {
      const p = profiles.get(row.id);
      return d3.symbol().type(symbols[p.dominant]).size(63 + p.strength * 46)();
    });
  scene.on('mousemove.detail', () => {
    const [px, py] = d3.mouse(scene.node());
    if (d3.event.buttons || px < 0 || py < 0 || px > w || py > h) return;
    let closest = null, distance = 19 * 19;
    for (const row of data) {
      const d = (x(row[view.x]) - px) ** 2 + (y(row[view.y]) - py) ** 2;
      if (d < distance) [closest, distance] = [row, d];
    }
    if (closest) showDetail(closest);
  });
  scatterView = {x, y, brush, brushLayer, circles};
  showScatterBox();
}

function projectedRange(scale, range) {
  if (!range) return null;
  const [left, right] = orderedRange(...scale.range());
  // Clip in data space first, avoiding pixel overflow if manually entered
  // numbers are beyond the plotted domain.
  const [min, max] = orderedRange(...scale.domain());
  const lo = Math.max(min, range[0]), hi = Math.min(max, range[1]);
  if (lo >= hi) return null;
  const [a, b] = orderedRange(scale(lo), scale(hi));
  return [Math.max(left, a), Math.min(right, b)];
}

function showScatterBox() {
  if (!scatterView) return;
  const {brush, brushLayer, x, y} = scatterView;
  const sx = projectedRange(x, state.scatter?.x), sy = projectedRange(y, state.scatter?.y);
  brushLayer.call(brush.move, sx && sy ? [[sx[0], sy[0]], [sx[1], sy[1]]] : null);
}

function createHistograms() {
  $('histograms').replaceChildren();
  histogramViews.clear();
  for (const def of HISTOGRAMS) {
    const card = document.createElement('section');
    card.className = 'panel hist-card ' + def.color;
    // Only fixed field definitions are interpolated; data from CSV uses textContent below.
    card.innerHTML = '<h3>' + def.label + '</h3>' +
      '<svg viewBox="0 0 290 143" aria-label="' + def.label + '分布圖"><title>' + def.label + '</title></svg>' +
      '<p class="hist-info" aria-live="polite"></p>' +
      '<details class="ranges"><summary>輸入或清除範圍</summary>' +
      '<div class="hist-fields range-grid"></div><div class="actions">' +
      '<button type="button" class="apply">套用</button><button type="button" class="clear">清除</button>' +
      '</div><p class="validation" role="alert" hidden></p></details>';
    card.dataset.stat = def.key;
    $('histograms').append(card);
    const w = 234, h = 99;
    const g = d3.select(card.querySelector('svg')).append('g').attr('transform', 'translate(36,8)');
    const x = d3.scaleLinear().domain(domain(def.key)).nice(8).range([0, w]);
    const histogram = d3.histogram().value(row => row[def.key]).domain(x.domain()).thresholds(x.ticks(8));
    const bins = histogram(data);
    const y = d3.scaleLinear().domain([0, Math.max(1, d3.max(bins, b => b.length))]).nice(3).range([h, 0]);
    const countTicks = y.ticks(4).filter(Number.isInteger);
    g.append('g').attr('class', 'grid').call(d3.axisLeft(y).tickValues(countTicks).tickSize(-w).tickFormat(''));
    g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + h + ')').call(d3.axisBottom(x).ticks(5));
    g.append('g').attr('class', 'axis').call(d3.axisLeft(y).tickValues(countTicks).tickFormat(d3.format('d')));
    function bars(className) {
      return g.append('g').attr('class', className).selectAll('rect').data(bins).enter().append('rect')
        .attr('x', bin => x(bin.x0) + 1)
        .attr('width', bin => Math.max(0, x(bin.x1) - x(bin.x0) - 2));
    }
    bars('whole').attr('y', bin => y(bin.length)).attr('height', bin => h - y(bin.length));
    const selected = bars('subset');
    const inputs = inputPair(card.querySelector('.hist-fields'), '', def.label);
    const note = card.querySelector('.hist-info');
    const message = card.querySelector('.validation');
    const button = card.querySelector('.clear');
    const setBounds = b => {
      if (b) state.ranges[def.key] = b;
      else delete state.ranges[def.key];
      message.hidden = true;
      sync();
      update();
    };
    function sync() {
      const range = state.ranges[def.key];
      inputs.forEach((field, i) => updateInput(field, range?.[i]));
      note.textContent = range ? '範圍 ' + mean.format(range[0]) + '–' + mean.format(range[1]) : '未指定範圍';
      button.disabled = !range;
    }
    const brush = d3.brushX().extent([[0, 0], [w, h]]).on('brush end', () => {
      if (!d3.event.sourceEvent) return;
      setBounds(d3.event.selection?.map(x.invert) || null);
    });
    const brushLayer = g.append('g').attr('class', 'stat-brush').call(brush);
    function move() {
      brushLayer.call(brush.move, projectedRange(x, state.ranges[def.key]));
    }
    card.querySelector('.apply').addEventListener('click', () => {
      try { setBounds(boundsOf(inputs)); move(); }
      catch (error) { message.textContent = error.message; message.hidden = false; }
    });
    button.addEventListener('click', () => { setBounds(null); move(); });
    histogramViews.set(def.key, {
      update(rows) {
        const counts = histogram(rows);
        selected.attr('y', (_bin, i) => y(counts[i].length))
          .attr('height', (_bin, i) => h - y(counts[i].length));
      },
      reset() { sync(); move(); },
    });
    sync();
  }
}

function filterDescription() {
  const bits = [];
  if (state.position) bits.push('位置 ' + state.position);
  if (state.team) bits.push('球隊 ' + state.team);
  if (state.scatter) bits.push('散佈圖圈選');
  for (const [key, range] of Object.entries(state.ranges)) {
    bits.push(HISTOGRAMS.find(x => x.key === key).label + ' ' + range.map(x => mean.format(x)).join('–'));
  }
  return bits.length ? bits.join(' · ') : '目前沒有篩選。';
}

function showDetail(row) {
  if (detail === row?.id) return;
  detail = row?.id || null;
  $('player-detail').textContent = row
    ? row.id + ' · ' + row.position + ' · ' + row.team + '｜' + row.height_cm + ' cm｜得分 ' +
      row.pts + ' · 籃板 ' + row.reb + ' · 助攻 ' + row.ast
    : '移到散佈圖上的符號查看，或按下方球員名稱。';
  scatterView?.circles.classed('focused', d => d.id === detail);
}

function updateTeams(summary) {
  const active = document.activeElement;
  const focusedTeam = active?.parentElement === $('team-list') ? active.__data__?.name : undefined;
  const teamList = d3.select('#team-list').selectAll('button').data(summary.teams.slice(0, 12), row => row.name);
  teamList.exit().remove();
  const added = teamList.enter().append('button').attr('type', 'button');
  added.append('span').attr('class', 'team-name');
  added.append('span').attr('class', 'meter').append('i');
  added.append('b');
  const buttons = added.merge(teamList).order()
    .attr('aria-pressed', row => String(row.name === state.team))
    .attr('aria-label', row => row.name + '，符合 ' + row.selected + ' 筆，共 ' + row.total + ' 筆')
    .on('click', row => {
      state.team = state.team === row.name ? '' : row.name;
      $('team').value = state.team;
      update();
    });
  buttons.select('.team-name').text(row => row.name);
  // D3 reorders the ranking as the selected counts change. Moving an existing
  // DOM button can drop focus, so restore that exact keyboard target.
  if (focusedTeam) {
    const target = buttons.filter(row => row.name === focusedTeam).node() || $('team');
    if (document.activeElement !== target) target.focus({preventScroll: true});
  }
  buttons.select('.meter i').style('width', row => (100 * row.selected / row.total) + '%');
  buttons.select('b').text(row => row.selected + '/' + row.total);
  $('team-map').toggleAttribute('hidden', custom);
  const map = d3.select('#team-map');
  map.selectAll('g').remove();
  if (custom) return;
  const scene = map.append('g');
  scene.append('path').attr('class', 'team-track').attr('d', 'M18 83L49 63 82 84 149 37 202 83 255 61 286 73 M18 101H286');
  const points = scene.selectAll('g').data(summary.teams).enter().append('g').attr('transform', row => {
    const p = teamsAt.get(row.name);
    return 'translate(' + p.x + ',' + p.y + ')';
  });
  points.append('circle').attr('class', row => 'team-pin' + (row.selected ? ' active' : ''))
    .attr('r', row => 6 + 4 * row.selected);
  points.append('text').attr('class', 'team-map-text').attr('text-anchor', 'middle').attr('y', 5)
    .text(row => row.selected);
  points.append('text').attr('class', 'team-map-label').attr('text-anchor', 'middle').attr('y', 31)
    .text(row => row.name);
}

function update() {
  const rows = selectRows(data, state), results = summarize(data, rows);
  const ids = new Set(rows.map(row => row.id));
  $('match-count').textContent = integer.format(results.count) + ' / ' + integer.format(results.total);
  $('position-counts').textContent = Object.entries(results.positions).map(([key, n]) => key + ' ' + n).join(' · ');
  for (const key of ['pts', 'reb', 'ast']) {
    const result = results.means[key];
    $('mean-' + key).textContent = result === null ? '—' : mean.format(result);
  }
  $('active-filters').textContent = filterDescription();
  $('empty').hidden = !!rows.length;
  scatterView?.circles.classed('filtered-out', row => !ids.has(row.id));
  for (const view of histogramViews.values()) view.update(rows);
  updateTeams(results);
  if (detail && !ids.has(detail)) showDetail(null);
  const items = d3.select('#players').selectAll('li').data(rows.slice(0, 15), row => row.id);
  items.exit().remove();
  const newItems = items.enter().append('li');
  newItems.append('button').attr('type', 'button').attr('class', 'player');
  newItems.merge(items).select('button').text(row => row.id)
    .attr('aria-label', row => '查看 ' + row.id)
    .on('focus', showDetail).on('click', showDetail);
  $('player-limit').hidden = rows.length <= 15;
  $('player-limit').textContent = '只列出前 15 位，可再縮小範圍。';
}

function reset() {
  Object.assign(state, {position: '', team: '', scatter: null, ranges: {}});
  $('position').value = '';
  $('team').value = '';
  $('box-error').hidden = true;
  syncScatterInputs();
  showScatterBox();
  for (const view of histogramViews.values()) view.reset();
  update();
}

function loadRecords(rows, local = false) {
  data = rows;
  custom = local;
  const maxima = Object.fromEntries(['pts', 'reb', 'ast'].map(key => [key, d3.max(data, d => d[key])]));
  profiles = new Map(data.map(row => [row.id, pointEncoding(row, maxima)]));
  const select = $('team');
  select.replaceChildren(new Option('全部球隊', ''));
  for (const name of [...new Set(data.map(row => row.team))].sort((a, b) => a.localeCompare(b, 'zh-Hant'))) {
    select.append(new Option(name, name));
  }
  $('source-badge').textContent = custom ? '本機資料 · ' + integer.format(data.length) + ' 筆，未上傳或保存'
    : '合成資料 · 9 位虛構球員，非 NBA 真實統計';
  $('restore-sample').hidden = !custom;
  showDetail(null);
  changeScatterInputs();
  createScatter();
  createHistograms();
  reset();
}

function setup() {
  $('view-mode').addEventListener('change', event => {
    state.mode = event.target.value;
    state.scatter = null;
    explainMode();
    changeScatterInputs();
    createScatter();
    update();
  });
  for (const key of ['position', 'team']) {
    $(key).addEventListener('change', event => { state[key] = event.target.value; update(); });
  }
  $('apply-box').addEventListener('click', () => {
    try {
      state.scatter = {x: boundsOf(scatterInputs.x), y: boundsOf(scatterInputs.y)};
      $('box-error').hidden = true;
      syncScatterInputs();
      showScatterBox();
      update();
    } catch (error) { $('box-error').textContent = error.message; $('box-error').hidden = false; }
  });
  $('clear-box').addEventListener('click', () => {
    state.scatter = null;
    $('box-error').hidden = true;
    syncScatterInputs();
    showScatterBox();
    update();
  });
  $('reset').addEventListener('click', reset);
  $('csv').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw Error('CSV 超過 512 KiB。');
      loadRecords(parseRows(d3.csvParseRows(await file.text())), true);
      $('file-status').textContent = '已載入本機檔案。重新整理頁面會清除它。';
    } catch (error) {
      $('file-status').textContent = error.message + ' 目前資料未更換。';
    } finally {
      event.target.value = '';
    }
  });
  $('restore-sample').addEventListener('click', () => {
    loadRecords(sample);
    $('file-status').textContent = '已還原九筆合成範例。';
    $('csv').focus();
  });
}

try {
  if (d3?.version !== '5.16.0') throw Error('找不到 D3.js 5.16.0。');
  const response = await fetch('./sample.csv');
  if (!response.ok) throw Error('無法讀取練習資料（HTTP ' + response.status + '）。');
  sample = parseRows(d3.csvParseRows(await response.text()));
  setup();
  loadRecords(sample);
  $('loading').hidden = true;
  $('app').hidden = false;
} catch (error) {
  $('loading').textContent = error.message + ' 請用 HTTP 伺服器開啟或重新整理。';
}
