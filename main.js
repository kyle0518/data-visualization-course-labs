import {sources, periods, unknown, prepare, fromSnapshot, summarize, reportCSV} from './data.mjs';

const $ = id => document.getElementById(id);
const format = n => n.toLocaleString('zh-TW');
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

function color(value, max) {
  const t = max ? value / max : 0;
  const channels = [239 - 233 * t, 245 - 145 * t, 241 - 147 * t];
  return 'rgb(' + channels.map(Math.round).join(',') + ')';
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
    const show = () => { $('mapHint').textContent = path.getAttribute('aria-label'); };
    const hide = () => { $('mapHint').textContent = '顏色越深，篩選範圍內的件數越多。'; };
    path.addEventListener('mouseenter', show);
    path.addEventListener('focus', show);
    path.addEventListener('mouseleave', hide);
    path.addEventListener('blur', hide);
    path.addEventListener('click', () => toggle(areaSelect, area));
    path.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle(areaSelect, area);
        show();
      }
    });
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
    const label = svg('text', {x: x / (3 * twiceArea), y: y / (3 * twiceArea) + 5});
    label.textContent = area.replace(/區$/, '');
    labels.append(label);
    $('map').append(path);
    paths.set(area, {path, label});
  }
  $('map').append(labels);
}

function renderMap(counts) {
  const max = Math.max(...[...paths.keys()].map(area => counts[area]));
  $('mapMax').textContent = format(max) + ' 件';
  $('mapHint').textContent = '顏色越深，篩選範圍內的件數越多。';
  for (const [area, {path, label}] of paths) {
    const n = counts[area];
    path.setAttribute('aria-label', area + ' · ' + format(n) + ' 件');
    path.setAttribute('aria-pressed', String(area === areaSelect.value));
    path.setAttribute('fill', color(n, max));
    label.setAttribute('stroke', color(n, max));
    label.setAttribute('fill', n > max * 0.69 ? 'white' : '#06191c');
  }
}

function chooseYear(year) {
  yearSelect.value = year;
  from.value = year && year + '-01-01' > data.min ? year + '-01-01' : data.min;
  to.value = year && year + '-12-31' < data.max ? year + '-12-31' : data.max;
  render();
}

function renderBars(id, counts, vertical) {
  const parent = $(id);
  const max = Math.max(1, ...Object.values(counts));
  parent.replaceChildren();
  for (const [label, n] of Object.entries(counts)) {
    const button = element('button');
    const bar = element('i');
    const value = element('b', format(n));
    button.setAttribute('aria-label', label + ' · ' + format(n) + ' 件');
    if (vertical) {
      bar.style.height = (n / max * 68) + '%';
      if (n) bar.style.minHeight = '2px';
      button.append(value, bar, label);
      button.addEventListener('click', () => {
        chooseYear(label);
        yearSelect.focus({preventScroll: true});
      });
    } else {
      const track = element('span');
      bar.style.width = (n / max * 100) + '%';
      track.append(bar);
      button.append(label, track, value);
      button.setAttribute('aria-pressed', String(typeSelect.value === label));
      button.addEventListener('click', () => {
        toggle(typeSelect, label);
        typeSelect.focus({preventScroll: true});
      });
    }
    parent.append(button);
  }
}

function renderPeriods(counts) {
  const chart = $('linechart');
  const max = Math.max(1, ...periods.map(p => counts[p]));
  const points = periods.map((p, i) => [40 + i * 80, 119 - 86 * counts[p] / max]);
  chart.replaceChildren(svg('line', {x1: 30, x2: 930, y1: 119, y2: 119, stroke: '#d3ddda'}));
  chart.append(svg('polyline', {
    points: points.map(p => p.join(',')).join(' '),
    stroke: '#00665f', 'stroke-width': 3, fill: 'none',
  }));
  points.forEach(([x, y], i) => {
    const marker = svg('circle', {cx: x, cy: y, r: 4, fill: '#00665f'});
    const value = svg('text', {x, y: y - 12});
    value.textContent = format(counts[periods[i]]);
    const period = svg('text', {x, y: 146});
    period.textContent = periods[i];
    chart.append(marker, value, period);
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
    const th = element('th', title);
    th.scope = 'col';
    heading.append(th);
  }
  const body = table.createTBody();
  const max = Math.max(...Object.values(matrix).flatMap(Object.values));
  function addRow(section, label, counts, total) {
    const row = section.insertRow();
    const th = element('th', label);
    th.scope = 'row';
    row.append(th);
    for (const period of slots) {
      const cell = row.insertCell();
      const n = counts[period];
      cell.textContent = format(n);
      if (section === body) {
        cell.style.backgroundColor = color(n, max);
        cell.style.color = n > max * 0.69 ? 'white' : '#06191c';
      }
    }
    row.insertCell().textContent = format(total);
  }
  for (const [label, counts] of Object.entries(matrix)) addRow(body, label, counts, totals[label]);
  addRow(table.createTFoot(), '合計', summary.byPeriod, summary.total);
}

function most(counts) {
  const entries = Object.entries(counts).filter(([name]) => name !== unknown);
  const n = Math.max(...entries.map(([, value]) => value));
  if (!n) return '無資料';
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
  $('selection').textContent = (filters.district || '全市') + ' · ' + (filters.type || '全部案類');
  $('total').textContent = format(summary.total);
  $('topDistrict').textContent = most(summary.byArea);
  $('topPeriod').textContent = most(summary.byPeriod);
  $('timeNote').textContent = '以時段中點分入兩小時區段，跨午夜接續計算。未分類 ' +
    format(summary.byPeriod[unknown]) + ' 件。各表顏色依該表最大值調整。';
  renderMap(summary.byArea);
  renderPeriods(summary.byPeriod);
  renderBars('trend', summary.years, true);
  renderBars('barchart', summary.byType, false);
  renderMatrix('heatmapDP', summary.areaHours, summary.byArea, summary);
  renderMatrix('heatmapCP', summary.typeHours, summary.byType, summary);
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
  const names = published ? ['summary.json'] : sources;
  const [geo, ...files] = await Promise.all(['Taipei.json', ...names].map(load));
  const {features} = JSON.parse(geo);
  data = published ? fromSnapshot(JSON.parse(files[0]))
    : prepare(files, features.map(f => f.properties.TNAME));
  for (const input of [from, to]) {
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
  const custom = new Option('自訂日期', 'custom');
  custom.disabled = true;
  yearSelect.add(custom);
  for (const type of data.types) typeSelect.add(new Option(type, type));
  for (const area of data.areas) areaSelect.add(new Option(area, area));
  typeSelect.addEventListener('change', render);
  areaSelect.addEventListener('change', render);
  yearSelect.addEventListener('change', () => chooseYear(yearSelect.value));
  $('reset').addEventListener('click', () => {
    typeSelect.value = areaSelect.value = '';
    chooseYear('');
  });
  $('coverage').textContent = data.min + ' 至 ' + data.max + ' · ' + data.types.length + ' 種案類';
  $('quality').textContent = '原始 ' + format(data.count + data.rejected) + ' 筆，其中 ' +
    data.rejected + ' 筆缺少可判讀的日期或案類，未納入統計。無法判讀的時段仍計入總件數。';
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
});
