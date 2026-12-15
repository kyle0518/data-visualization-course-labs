import {periods, unknown, fromSnapshot, summarize, reportCSV, countBands, threshold} from './aggregate.mjs';

const $ = id => document.getElementById(id);
const format = n => published && n === 0 ? '—' : n.toLocaleString('zh-TW');
const yearSelect = $('selectYearButton');
const typeSelect = $('selectCaseButton');
const areaSelect = $('district');
const from = $('from'), to = $('to');
let data;
const paths = new Map();

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);
const share = (n, total) => published && !n ? '無公開值' : total ? (100 * n / total).toFixed(1) + '%' : '無資料';
const bandFor = (n, bands) => bands.find(band => n <= band.high);
let areaCounts, cityCount, selectedPeriod = '', current;

function updateAreaHint(area) {
  const active = area || areaSelect.value;
  $('mapHint').textContent = active
    ? active + ' · ' + format(areaCounts[active]) + ' 件' +
      (cityCount && (!published || areaCounts[active]) ? ' · 占全市 ' + share(areaCounts[active], cityCount) : '')
    : '全市合計 ' + format(cityCount) + ' 件';
  for (const el of document.querySelectorAll('[data-area]')) {
    el.classList.toggle('inspecting', el.dataset.area === area);
  }
}

function inspectArea(target, area) {
  for (const event of ['mouseenter', 'focus']) target.addEventListener(event, () => updateAreaHint(area));
  for (const event of ['mouseleave', 'blur']) target.addEventListener(event, () => updateAreaHint(''));
}

function activateSVG(node, fn) {
  node.addEventListener('click', fn);
  node.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  });
}

function toggle(select, value) {
  select.value = select.value === value ? '' : value;
  render();
}

// A local equirectangular projection for Taipei's small geographic extent.
// The supplied GeoJSON contains one polygon per district.
function buildMap(features) {
  const points = features.flatMap(f => f.geometry.coordinates.flat());
  const longitudes = points.map(([x]) => x), latitudes = points.map(([, y]) => y);
  const west = Math.min(...longitudes), north = Math.max(...latitudes);
  const dx = Math.cos(north * Math.PI / 180);
  const width = (Math.max(...longitudes) - west) * dx;
  const height = north - Math.min(...latitudes);
  const scale = Math.min(424 / width, 524 / height);
  const project = ([lon, lat]) => [
    220 + ((lon - west) * dx - width / 2) * scale,
    270 + (north - lat - height / 2) * scale,
  ];
  const labels = svg('g', {'aria-hidden': 'true'});
  for (const feature of features) {
    const area = feature.properties.TNAME;
    const rings = feature.geometry.coordinates.map(ring => ring.map(project));
    const d = rings.map(r => 'M' + r.map(p => p.map(n => n.toFixed(2)).join(',')).join('L') + 'Z').join('');
    const path = svg('path', {d, role: 'button', tabindex: '0', 'data-area': area, 'fill-rule': 'evenodd'});
    inspectArea(path, area);
    activateSVG(path, () => toggle(areaSelect, area));
    // Area-weighted centroid, with short labels in the dense city centre.
    let x = 0, y = 0, twiceArea = 0;
    const outer = rings[0];
    for (let i = 1; i < outer.length; i++) {
      const [x0, y0] = outer[i - 1], [x1, y1] = outer[i];
      const cross = x0 * y1 - x1 * y0;
      x += (x0 + x1) * cross;
      y += (y0 + y1) * cross;
      twiceArea += cross;
    }
    const offsetX = ({大同區: -3, 中正區: -5, 大安區: 7, 松山區: 3})[area] || 0;
    const label = svg('text', {x: x / (3 * twiceArea) + offsetX, y: y / (3 * twiceArea) + 5});
    label.textContent = area.replace(/區$/, '');
    labels.append(label);
    $('map').append(path);
    paths.set(area, {path, label});
  }
  $('map').append(labels);
}

function renderMap(counts) {
  areaCounts = counts;
  cityCount = sum(counts);
  const bands = countBands(Math.max(...Object.values(counts)), published ? threshold : 1);
  $('legend').replaceChildren();
  for (const {low, high, fill} of bands) {
    const item = element('span', low === high ? format(low) : format(low) + '–' + format(high));
    if (published && high === 0) {
      item.textContent = '無公開值';
      item.dataset.empty = 'true';
    }
    item.setAttribute('role', 'listitem');
    item.style.setProperty('--swatch', fill);
    $('legend').append(item);
  }
  for (const [area, {path, label}] of paths) {
    const n = counts[area];
    const {fill, ink} = bandFor(n, bands);
    path.setAttribute('aria-label', area + ' · ' + format(n) + ' 件');
    path.setAttribute('aria-pressed', String(area === areaSelect.value));
    path.setAttribute('fill', fill);
    label.setAttribute('stroke', fill);
    label.setAttribute('fill', ink);
  }
  renderRanking('areaRanking', counts, areaSelect);
  updateAreaHint('');
}

function dateRange(key) {
  if (!key) return [data.min, data.max];
  const month = key.length === 7;
  if (published) {
    if (month) return [key, key];
    const start = key + '-01', end = key + '-12';
    return [start < data.min ? data.min : start, end > data.max ? data.max : end];
  }
  const start = key + (month ? '-01' : '-01-01');
  const end = month
    ? new Date(Date.UTC(+key.slice(0, 4), +key.slice(5), 0)).toISOString().slice(0, 10)
    : key + '-12-31';
  return [start < data.min ? data.min : start, end > data.max ? data.max : end];
}

function chooseYear(key) {
  [from.value, to.value] = dateRange(key);
  render();
}

function renderRanking(id, counts, select) {
  const parent = $(id);
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = entries[0][1] || 1;
  const fragment = document.createDocumentFragment();
  for (const [key, n] of entries) {
    const button = element('button');
    button.dataset.key = key;
    button.setAttribute('aria-label', key + ' · ' + format(n) + ' 件');
    button.setAttribute('aria-pressed', String(select.value === key));
    if (select === areaSelect) {
      button.dataset.area = key;
      inspectArea(button, key);
    }
    const track = element('span'), bar = element('i');
    bar.style.width = n / max * 100 + '%';
    if (n) bar.style.minWidth = '2px';
    track.append(bar);
    button.append(key, track, element('b', format(n)));
    button.addEventListener('click', () => {
      toggle(select, key);
      parent.querySelector('[data-key="' + CSS.escape(key) + '"]').focus({preventScroll: true});
    });
    fragment.append(button);
  }
  parent.replaceChildren(fragment);
}

function trendBars(id, counts, active = '') {
  const parent = $(id), max = Math.max(1, ...Object.values(counts));
  parent.replaceChildren();
  for (const [key, n] of Object.entries(counts)) {
    const button = element('button');
    const bar = element('i');
    const month = key.length === 7;
    const label = month ? Number(key.slice(5)) + ' 月' : key;
    button.setAttribute('aria-label', key + ' · ' + format(n) + ' 件');
    button.setAttribute('aria-pressed', String(key === active));
    bar.style.height = (n / max * 65) + '%';
    if (n) bar.style.minHeight = '2px';
    button.append(element('b', format(n)), bar, element('span', label));
    button.addEventListener('click', () => {
      chooseYear(key === active ? key.slice(0, 4) : key);
      $('zoomOut').focus({preventScroll: true});
    });
    parent.append(button);
  }
}

function renderTrend(summary, filters) {
  const year = filters.from.slice(0, 4);
  const singleYear = year === filters.to.slice(0, 4);
  const [first, last] = dateRange(year);
  const wholeYear = first === filters.from && last === filters.to;
  yearSelect.value = wholeYear ? year :
    (filters.from === data.min && filters.to === data.max ? '' : 'custom');
  $('trend').hidden = singleYear;
  $('monthTrend').hidden = $('zoomOut').hidden = !singleYear;
  $('trendLabel').textContent = singleYear ? year + ' 年各月件數' : '歷年件數';
  trendBars('trend', summary.years);
  let series = summary.years;
  if (singleYear) {
    const candidate = filters.from.slice(0, 7);
    const selected = dateRange(candidate).every((date, i) => date === (i ? filters.to : filters.from));
    // When zoomed to one month, keep the other months as clearly labelled context.
    if (selected && !wholeYear) {
      series = summarize(data, {...filters, from: first, to: last}).months;
    } else {
      series = summary.months;
    }
    trendBars('monthTrend', series, selected ? candidate : '');
    $('trendNote').textContent = selected && !wholeYear
      ? '比較全年各月。框線為已選月份，再點可回到全年。'
      : '點月份查看該月。起訖月只統計所選日期。';
    $('zoomOut').textContent = wholeYear ? '全部年份' : '回到 ' + year + ' 年';
    $('zoomOut').onclick = () => {
      chooseYear(wholeYear ? '' : year);
      if ($('zoomOut').hidden) yearSelect.focus({preventScroll: true});
    };
  } else {
    $('trendNote').textContent = '點年份查看各月件數。首尾年可能只包含部分日期。';
  }
  if (published && !singleYear) $('trendNote').textContent = '點年份查看各月公開件數，各年涵蓋月份可能不同。';
  if (published && singleYear && (wholeYear || filters.from !== filters.to)) $('trendNote').textContent = '點月份篩選。未公開的月份不計入合計。';
  $('trendSummary').textContent = !sum(series) ? (published ? '這段期間沒有可公開的資料。' : '這段期間沒有符合條件的紀錄。')
    : (singleYear ? '月件數最高：' : '年件數最高：') + most(series);
}

function inspectPeriod(label = '') {
  const active = label || selectedPeriod;
  const n = current.byPeriod[active];
  $('periodDetail').textContent = active
    ? active + ' · ' + format(n) + ' 件' + (current.total ? ' · 占篩選總數 ' + share(n, current.total) : '')
    : '時段最高：' + most(current.byPeriod);
  $('clearPeriod').hidden = !selectedPeriod;
  for (const node of document.querySelectorAll('[data-period]')) {
    node.classList.toggle('inspecting', node.dataset.period === active);
    if (node.hasAttribute('aria-pressed')) {
      node.setAttribute('aria-pressed', String(node.dataset.period === selectedPeriod));
    }
  }
}

function pinPeriod(label) {
  selectedPeriod = label === selectedPeriod ? '' : label;
  inspectPeriod();
  // Keep the corresponding column visible on narrow screens, without moving the page.
  if (selectedPeriod) {
    const target = $('heatmapDP').querySelector('thead button[aria-pressed="true"]');
    const wrap = $('heatmapDP').parentElement;
    wrap.scrollLeft += target.getBoundingClientRect().left - wrap.getBoundingClientRect().left
      - wrap.clientWidth / 2 + target.clientWidth / 2;
  }
}

function renderPeriods(counts) {
  const chart = $('linechart');
  const max = Math.max(1, ...periods.map(p => counts[p]));
  const points = periods.map((p, i) => [40 + i * 80, 135 - 95 * counts[p] / max]);
  chart.replaceChildren();
  for (const y of [40, 87.5, 135]) {
    chart.append(svg('line', {x1: 0, x2: 960, y1: y, y2: y, stroke: '#d3ddda', 'stroke-dasharray': '4 4'}));
  }
  const coords = points.map(p => p.join(',')).join(' ');
  chart.append(svg('polygon', {points: '40,135 ' + coords + ' 920,135', fill: '#e2f3ef'}));
  chart.append(svg('polyline', {points: coords, stroke: '#13776f', 'stroke-width': 3, fill: 'none'}));
  points.forEach(([x, y], i) => {
    const key = periods[i], n = counts[key];
    const group = svg('g', {'data-period': key, role: 'button', tabindex: 0, 'aria-pressed': false,
      'aria-label': key + ' · ' + format(n) + ' 件'});
    group.append(svg('rect', {x: x - 38, y: 2, width: 76, height: 170, rx: 6}));
    const marker = svg('circle', {cx: x, cy: y, r: 5});
    const value = svg('text', {x, y: y - 14});
    value.textContent = format(n);
    const period = svg('text', {x, y: 161});
    period.textContent = key;
    group.append(marker, value, period);
    activateSVG(group, () => pinPeriod(key));
    for (const event of ['mouseenter', 'focus']) group.addEventListener(event, () => inspectPeriod(key));
    for (const event of ['mouseleave', 'blur']) group.addEventListener(event, () => inspectPeriod());
    chart.append(group);
  });
}

function renderMatrix(id, matrix, totals, summary) {
  const table = $(id);
  table.tHead?.remove();
  table.tBodies[0]?.remove();
  table.tFoot?.remove();
  const slots = [...periods, unknown];
  const heading = table.createTHead().insertRow();
  for (const title of [id === 'heatmapDP' ? '行政區' : '案類', ...slots, '合計']) {
    const th = element('th');
    if (slots.includes(title)) {
      const button = element('button', title);
      button.setAttribute('aria-pressed', 'false');
      button.dataset.period = title;
      button.addEventListener('click', () => pinPeriod(title));
      th.append(button);
    } else {
      th.textContent = title;
    }
    th.scope = 'col';
    heading.append(th);
  }
  const body = table.createTBody();
  const bands = countBands(Math.max(...Object.values(matrix).flatMap(Object.values)));
  const select = id === 'heatmapDP' ? areaSelect : typeSelect;
  function addRow(section, label, counts, total) {
    const row = section.insertRow();
    const th = element('th');
    if (section === body) {
      const button = element('button', label);
      button.dataset.row = label;
      button.setAttribute('aria-pressed', String(select.value === label));
      button.addEventListener('click', () => {
        toggle(select, label);
        table.querySelector('[data-row="' + CSS.escape(label) + '"]').focus({preventScroll: true});
      });
      if (select === areaSelect) {
        row.dataset.area = label;
        inspectArea(button, label);
      }
      th.append(button);
    } else {
      th.textContent = label;
    }
    th.scope = 'row';
    row.append(th);
    for (const period of slots) {
      const cell = row.insertCell();
      const n = counts[period];
      cell.textContent = format(n);
      cell.dataset.period = period;
      if (section === body) {
        const {fill, ink} = bandFor(n, bands);
        cell.style.backgroundColor = fill;
        cell.style.color = ink;
      }
    }
    row.insertCell().textContent = format(total);
  }
  for (const [label, counts] of Object.entries(matrix)) addRow(body, label, counts, totals[label]);
  addRow(table.createTFoot(), '合計', summary.byPeriod, summary.total);
}

function renderCalendar(summary) {
  const table = $('calendar');
  table.tHead?.remove();
  table.tBodies[0]?.remove();
  const head = table.createTHead().insertRow();
  const headings = ['年份', ...Array.from({length: 12}, (_, i) => (i + 1) + '月'), '合計'];
  for (const label of headings) {
    const th = element('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  const bands = countBands(Math.max(...Object.values(summary.months)), threshold);
  for (const [year, total] of Object.entries(summary.years)) {
    const row = body.insertRow();
    const title = element('th', year);
    title.scope = 'row';
    row.append(title);
    for (let m = 1; m <= 12; m++) {
      const key = year + '-' + String(m).padStart(2, '0');
      const cell = row.insertCell();
      const n = summary.months[key];
      if (n === undefined) {
        cell.setAttribute('aria-label', '篩選範圍外');
      } else if (!n) {
        cell.textContent = '—';
        cell.setAttribute('aria-label', '未公開或無資料');
      } else {
        const {fill, ink} = bandFor(n, bands);
        const month = element('button', format(n));
        month.dataset.month = key;
        month.setAttribute('aria-label', key + ' · 公開 ' + format(n) + ' 件');
        month.style.color = ink;
        month.style.backgroundColor = fill;
        month.addEventListener('click', () => {
          chooseYear(key);
          $('zoomOut').focus();
        });
        cell.append(month);
      }
    }
    row.insertCell().textContent = format(total);
  }
}

function most(counts) {
  const entries = Object.entries(counts).filter(([name]) => name !== unknown);
  const n = Math.max(...entries.map(([, value]) => value));
  if (!n) return published ? '無公開值' : '無資料';
  const tied = entries.filter(([, value]) => value === n);
  const label = tied.length === 1 ? tied[0][0] : tied.length + ' 項並列';
  return label + ' · ' + format(n) + ' 件';
}

function download(report) {
  const file = new Blob([report], {type: 'text/csv;charset=utf-8'});
  const a = element('a');
  a.href = URL.createObjectURL(file);
  a.download = 'taipei-' + from.value + '-' + to.value + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function render() {
  const filters = {from: from.value, to: to.value, type: typeSelect.value, district: areaSelect.value};
  $('export').disabled = true;
  $('error').hidden = true;
  let summary;
  try {
    summary = summarize(data, filters);
  } catch (error) {
    $('results').hidden = true;
    $('error').textContent = error.message;
    $('error').hidden = false;
    return;
  }
  $('results').hidden = false;
  $('empty').hidden = summary.total !== 0;
  $('selection').textContent = (published ? '已公開 · ' : '') + (filters.district || '全市') + ' · ' + (filters.type || '全部案類');
  $('total').textContent = format(summary.total);
  current = summary;
  const city = sum(summary.compareArea);
  $('districtMetric').textContent = filters.district
    ? (published ? '占同期同案類全市公開件數' : '占同期同案類全市件數')
    : (published ? '公開件數最多的行政區' : '件數最多的行政區');
  $('topDistrict').textContent = filters.district
    ? share(summary.total, city) + ' · 全市 ' + format(city) + ' 件' : most(summary.byArea);
  $('clearArea').hidden = !filters.district;
  $('clearType').hidden = !filters.type;
  $('mapScope').textContent = '同期間全市 · ' + (filters.type || '全部案類') + ' · 顏色越深件數越多';
  $('typeScope').textContent = '同期間' + (filters.district || '全市') + '各案類。點選篩選，再點取消。';
  renderMap(summary.compareArea);
  renderTrend(summary, filters);
  renderRanking('barchart', summary.compareType, typeSelect);
  if (published) {
    $('topPeriod').textContent = most(summary.months);
    renderCalendar(summary);
  } else {
    $('topPeriod').textContent = most(summary.byPeriod);
    $('timeNote').textContent = '以時段中點分入兩小時區段，跨午夜接續計算。未分類 ' +
      format(summary.byPeriod[unknown]) + ' 件。';
    renderPeriods(summary.byPeriod);
    renderMatrix('heatmapDP', summary.areaHours, summary.byArea, summary);
    renderMatrix('heatmapCP', summary.typeHours, summary.byType, summary);
    inspectPeriod();
  }
  // A bookmarked view contains aggregate filters only, never case locations.
  const bookmark = new URL(location.href);
  bookmark.search = '';
  if (filters.from !== data.min) bookmark.searchParams.set('from', filters.from);
  if (filters.to !== data.max) bookmark.searchParams.set('to', filters.to);
  if (filters.type) bookmark.searchParams.set('type', filters.type);
  if (filters.district) bookmark.searchParams.set('district', filters.district);
  history.replaceState(null, '', bookmark);
  $('export').onclick = () => download(reportCSV(summary, filters));
  $('export').disabled = summary.total === 0;
}

async function load(name) {
  const response = await fetch(name);
  if (!response.ok) throw Error(name + '：HTTP ' + response.status);
  return response.text();
}

// The Pages build explicitly opts into pre-aggregated data. A missing snapshot
// is an error, not permission to fetch the raw address CSVs as a fallback.
const published = document.documentElement.hasAttribute('data-summary');

async function start() {
  const local = published ? null : await import('./data.mjs');
  const names = published ? ['summary.json'] : local.sources;
  const [geo, ...files] = await Promise.all(['Taipei.json', ...names].map(load));
  const {features} = JSON.parse(geo);
  data = published ? fromSnapshot(JSON.parse(files[0]))
    : local.prepare(files, features.map(f => f.properties.TNAME));
  $('timePanel').hidden = published;
  $('monthlyPanel').hidden = $('release').hidden = !published;
  if (published) {
    $('fromLabel').textContent = '起月';
    $('toLabel').textContent = '迄月';
    $('emptyMessage').textContent = '此條件沒有可公開的資料，不代表沒有案件。';
    $('timeMetric').textContent = '公開件數最多的月份';
    $('overviewNote').textContent = '只統計已公開的月份組合。未公開數量不納入計算，這些數字並非犯罪率。';
    $('export').lastChild.textContent = '下載公開月報 CSV';
  }
  for (const input of [from, to]) {
    if (published) {
      input.type = 'month';
      input.placeholder = 'YYYY-MM';
    }
    input.min = data.min;
    input.max = data.max;
    input.addEventListener('input', () => {
      yearSelect.value = 'custom';
      render();
    });
  }
  for (let y = Number(data.min.slice(0, 4)); y <= Number(data.max.slice(0, 4)); y++) {
    yearSelect.add(new Option(y + ' 年', y));
  }
  const custom = new Option(published ? '自訂月份' : '自訂日期', 'custom');
  custom.disabled = true;
  yearSelect.add(custom);
  for (const type of data.types) typeSelect.add(new Option(type, type));
  for (const area of data.areas) areaSelect.add(new Option(area, area));
  typeSelect.addEventListener('change', render);
  areaSelect.addEventListener('change', render);
  yearSelect.addEventListener('change', () => chooseYear(yearSelect.value));
  const reset = () => {
    typeSelect.value = areaSelect.value = selectedPeriod = '';
    chooseYear('');
  };
  $('reset').addEventListener('click', reset);
  $('clearEmpty').addEventListener('click', reset);
  $('clearArea').addEventListener('click', () => toggle(areaSelect, areaSelect.value));
  $('clearType').addEventListener('click', () => toggle(typeSelect, typeSelect.value));
  $('clearPeriod').addEventListener('click', () => pinPeriod(selectedPeriod));
  $('coverage').textContent = (published ? '公開月報 · ' : '本機完整模式 · ') +
    data.min + ' 至 ' + data.max + ' · ' + data.types.length + ' 類來源資料';
  $('quality').textContent = published
    ? '只發佈月份、行政區、案類及達門檻的件數，不含單日、時段、個案位置或省略前的合計。'
    : '原始 ' + format(data.count + data.rejected) + ' 筆，其中 ' + data.rejected +
      ' 筆缺少可判讀的日期或案類，未納入統計。無法判讀的時段仍計入總件數。';
  $('disclosure').textContent = published
    ? '這些措施減少個案細節，不是正式的匿名化保證。請勿嘗試比對或識別個案。'
    : '本機模式會讀取原始 CSV，部分組合只有一件。請勿直接公開此目錄；展示時使用彙整建置。';
  buildMap(features);
  const query = new URLSearchParams(location.search);
  from.value = query.get('from') || data.min;
  to.value = query.get('to') || data.max;
  if (data.types.includes(query.get('type'))) typeSelect.value = query.get('type');
  if (data.areas.includes(query.get('district'))) areaSelect.value = query.get('district');
  if (from.value !== data.min || to.value !== data.max) yearSelect.value = 'custom';
  render();
  $('loading').hidden = true;
  $('app').hidden = false;
}

start().catch(error => {
  const hint = published ? '請確認 summary.json 與 Taipei.json 均可讀取。'
    : '請用 HTTP 伺服器開啟，確認六份 CSV 與 Taipei.json 都在同一目錄，再重新整理。';
  $('loading').textContent = '資料載入失敗。' + hint + error.message;
  $('loading').setAttribute('role', 'alert');
  $('retry').hidden = false;
  $('retry').onclick = () => location.reload();
});
