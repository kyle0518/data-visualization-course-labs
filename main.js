import {periods, unknown, fromSnapshot, summarize, reportCSV, countBands, threshold} from './aggregate.mjs';

const $ = id => document.getElementById(id);
const format = n => published && n === 0 ? '—' : n.toLocaleString('zh-TW');
const yearSelect = $('selectYearButton');
const typeSelect = $('selectCaseButton');
const areaSelect = $('district');
const from = $('from'), to = $('to');
let data;
const d3 = globalThis.d3;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function selection(id) {
  return d3.select('#' + id);
}

function svgButton(nodes, action) {
  nodes.attr('role', 'button').attr('tabindex', 0)
    .on('click.select', action)
    .on('keydown.select', function (datum) {
      const {key} = d3.event; // D3 v5 passes the datum; the DOM event is d3.event.
      if (key !== 'Enter' && key !== ' ') return;
      d3.event.preventDefault();
      action.call(this, datum);
    });
}

const sum = counts => d3.sum(Object.values(counts));
const entries = counts => Object.entries(counts).map(([key, n]) => ({key, n}));
const share = (n, total) => published && !n ? '無公開值' : total ? (100 * n / total).toFixed(1) + '%' : '無資料';
let areaCounts, cityCount, selectedPeriod = '', current, mapPaths, mapLabels;

function useBands(values, minimum = 1) {
  const bands = countBands(d3.max(values) || 0, minimum);
  // D3 threshold scales use exclusive upper bounds. The public gap 1–4 does
  // not get a colour of its own: those values never reach the public renderer.
  return {bands, shade: d3.scaleThreshold().domain(bands.slice(0, -1).map(b => b.high + 1)).range(bands)};
}

function countScale(values, range) {
  const max = Math.max(1, d3.max(values) || 0);
  return d3.scaleLinear().domain([0, max]).range(range);
}

function countTicks(scale) {
  const ticks = scale.ticks(4).filter(Number.isInteger);
  return ticks.length >= 2 ? ticks : scale.domain();
}

function updateAreaHint(area) {
  const active = area || areaSelect.value;
  $('mapHint').textContent = active
    ? active + ' · ' + format(areaCounts[active]) + ' 件' +
      (cityCount && (!published || areaCounts[active]) ? ' · 占全市 ' + share(areaCounts[active], cityCount) : '')
    : '全市合計 ' + format(cityCount) + ' 件';
  d3.selectAll('[data-area]').classed('inspecting', function () {
    return this.dataset.area === area;
  });
}

function inspectAreas(nodes, getArea) {
  nodes.on('mouseenter.area focus.area', datum => updateAreaHint(getArea(datum)))
    .on('mouseleave.area blur.area', () => updateAreaHint(''));
}

function toggle(select, value) {
  select.value = select.value === value ? '' : value;
  render();
}

// Keep the equirectangular look of the original local map. D3 fits the
// already-planar district boundaries without a spherical winding assumption.
function buildMap(features) {
  const mapScale = Math.cos(25.15 * Math.PI / 180);
  const planar = features.map(feature => ({
    ...feature,
    geometry: {
      ...feature.geometry,
      coordinates: feature.geometry.coordinates.map(ring =>
        ring.map(([lon, lat]) => [lon * mapScale, lat]))
    }
  }));
  const projection = d3.geoIdentity().reflectY(true).fitExtent([[8, 8], [432, 532]], {
    type: 'FeatureCollection', features: planar
  });
  const path = d3.geoPath(projection);
  const district = feature => feature.properties.TNAME;
  const map = selection('map');
  mapPaths = map.append('g').attr('class', 'district-shapes').selectAll('path')
    .data(planar, district).join('path')
    .attr('d', path).attr('data-area', district).attr('fill-rule', 'evenodd');
  svgButton(mapPaths, feature => toggle(areaSelect, district(feature)));
  inspectAreas(mapPaths, district);
  const offsets = {大同區: -3, 中正區: -5, 大安區: 7, 松山區: 3};
  mapLabels = map.append('g').attr('class', 'district-labels').attr('aria-hidden', 'true')
    .selectAll('text').data(planar, district).join('text')
    .attr('x', feature => path.centroid(feature)[0] + (offsets[district(feature)] || 0))
    .attr('y', feature => path.centroid(feature)[1] + 5)
    .text(feature => district(feature).replace(/區$/, ''));
}

function renderMap(counts) {
  areaCounts = counts;
  cityCount = sum(counts);
  const {bands, shade} = useBands(Object.values(counts), published ? threshold : 1);
  selection('legend').selectAll('span').data(bands, b => b.low).join('span')
    .attr('role', 'listitem').attr('data-empty', b => published && b.high === 0 ? 'true' : null)
    .style('--swatch', b => b.fill)
    .text(({low, high}) => published && high === 0 ? '無公開值'
      : low === high ? format(low) : format(low) + '–' + format(high));
  const area = feature => feature.properties.TNAME;
  mapPaths.attr('aria-label', f => area(f) + ' · ' + format(counts[area(f)]) + ' 件')
    .attr('aria-pressed', f => String(area(f) === areaSelect.value))
    .attr('fill', f => shade(counts[area(f)]).fill);
  mapLabels.attr('stroke', f => shade(counts[area(f)]).fill).attr('fill', f => shade(counts[area(f)]).ink);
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
  const ordered = entries(counts).sort((a, b) => d3.descending(a.n, b.n));
  const length = countScale(ordered.map(d => d.n), [0, 100]);
  const rows = selection(id).selectAll('button').data(ordered, d => d.key).join(enter => {
    const button = enter.append('button').attr('type', 'button');
    button.append('span').attr('class', 'rank-label');
    const bar = button.append('svg').attr('class', 'rank-plot')
      .attr('viewBox', '0 0 100 8').attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true');
    bar.append('rect').attr('class', 'rank-rail').attr('width', 100).attr('height', 8);
    bar.append('rect').attr('class', 'rank-bar').attr('height', 8);
    button.append('b');
    return button;
  }).attr('data-key', d => d.key)
    .attr('aria-label', ({key, n}) => key + ' · ' + format(n) + ' 件')
    .attr('aria-pressed', d => String(select.value === d.key))
    .on('click.select', function (d) {
      toggle(select, d.key);
      this.focus({preventScroll: true});
    });
  if (select === areaSelect) {
    rows.attr('data-area', d => d.key);
    inspectAreas(rows, d => d.key);
  }
  rows.select('.rank-label').text(d => d.key);
  rows.select('.rank-bar').attr('width', d => d.n ? Math.max(1, length(d.n)) : 0);
  rows.select('b').text(d => format(d.n));
}

function trendBars(id, counts, active = '') {
  const chart = selection(id);
  const {width, height, left, right, top, bottom} = {
    width: Math.max(340, Object.keys(counts).length * 41 + 50),
    height: 180, left: 42, right: 8, top: 22, bottom: 154,
  };
  const values = entries(counts);
  const x = d3.scaleBand().domain(values.map(d => d.key)).range([left, width - right]).paddingInner(.08);
  const y = countScale(values.map(d => d.n), [bottom, top]);
  const label = key => key.length === 7 ? Number(key.slice(5)) + ' 月' : key;
  const axisLeft = d3.axisLeft(y).tickValues(countTicks(y)).tickFormat(n => n.toLocaleString('zh-TW'))
    .tickSizeInner(-(width - left - right)).tickSizeOuter(0).tickPadding(6);
  const axisBottom = d3.axisBottom(x).tickSize(0).tickPadding(8).tickFormat(label);
  chart.attr('viewBox', '0 0 ' + width + ' ' + height)
    .style('--min-chart-width', width + 'px');
  const axes = chart.selectAll('g.trend-axis').data(['y', 'x'], d => d).join('g')
    .attr('class', d => 'trend-axis trend-axis--' + d)
    .attr('aria-hidden', 'true');
  axes.filter(d => d === 'y').attr('transform', 'translate(' + left + ',0)').call(axisLeft);
  axes.filter(d => d === 'x').attr('transform', 'translate(0,' + bottom + ')').call(axisBottom);
  const marks = chart.selectAll('g.trend-mark').data(values, d => d.key).join(enter => {
    const node = enter.append('g').attr('class', 'trend-mark');
    node.append('rect').attr('class', 'trend-hit').attr('rx', 6);
    node.append('rect').attr('class', 'trend-bar').attr('rx', 4);
    node.append('text').attr('class', 'trend-value').attr('aria-hidden', 'true');
    return node;
  }).attr('transform', d => 'translate(' + x(d.key) + ',0)')
    .attr('aria-pressed', d => String(d.key === active))
    .attr('aria-label', ({key, n}) => key + ' · ' + format(n) + ' 件');
  svgButton(marks, ({key}) => {
    chooseYear(key === active ? key.slice(0, 4) : key);
    $('zoomOut').focus({preventScroll: true});
  });
  marks.select('.trend-hit').attr('width', x.bandwidth()).attr('y', 3).attr('height', height - 5);
  const barWidth = Math.min(56, x.bandwidth() * .6);
  marks.select('.trend-bar').attr('width', barWidth).attr('x', (x.bandwidth() - barWidth) / 2)
    .attr('y', d => d.n ? Math.min(bottom - 2, y(d.n)) : bottom)
    .attr('height', d => d.n ? Math.max(2, bottom - y(d.n)) : 0);
  marks.select('.trend-value').attr('x', x.bandwidth() / 2)
    .attr('y', d => y(d.n) - 6).text(d => format(d.n));
}

function renderTrend(summary, filters) {
  const year = filters.from.slice(0, 4);
  const singleYear = year === filters.to.slice(0, 4);
  const [first, last] = dateRange(year);
  const wholeYear = first === filters.from && last === filters.to;
  yearSelect.value = wholeYear ? year :
    (filters.from === data.min && filters.to === data.max ? '' : 'custom');
  $('trendWrap').hidden = singleYear;
  $('monthTrendWrap').hidden = $('zoomOut').hidden = !singleYear;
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
  const chart = selection('linechart');
  const x = d3.scalePoint().domain(periods).range([80, 920]);
  const y = countScale(periods.map(p => counts[p]), [135, 40]);
  const values = periods.map(key => ({key, n: counts[key]}));
  const line = d3.line().x(d => x(d.key)).y(d => y(d.n));
  const area = d3.area().x(d => x(d.key)).y0(y(0)).y1(d => y(d.n));
  chart.selectAll('g.period-axis').data(['y', 'x']).join('g')
    .attr('class', d => 'period-axis period-axis--' + d).attr('aria-hidden', 'true')
    .each(function (d) {
      const axis = d3.select(this);
      if (d === 'y') {
        axis.attr('transform', 'translate(42,0)')
          .call(d3.axisLeft(y).tickValues(countTicks(y)).tickSize(-911).tickSizeOuter(0).tickPadding(6));
      } else {
        axis.attr('transform', 'translate(0,142)')
          .call(d3.axisBottom(x).tickSize(0).tickPadding(10));
      }
    });
  chart.selectAll('path.period-area').data([values]).join('path').attr('class', 'period-area').attr('d', area);
  chart.selectAll('path.period-line').data([values]).join('path').attr('class', 'period-line').attr('d', line);
  const marks = chart.selectAll('g.period-mark').data(values, d => d.key).join(enter => {
    const node = enter.append('g').attr('class', 'period-mark');
    node.append('rect').attr('x', -35).attr('y', 2).attr('width', 70).attr('height', 170).attr('rx', 6);
    node.append('circle').attr('r', 5);
    node.append('text').attr('aria-hidden', 'true');
    return node;
  }).attr('transform', d => 'translate(' + x(d.key) + ',0)')
    .attr('data-period', d => d.key).attr('aria-pressed', d => String(d.key === selectedPeriod))
    .attr('aria-label', ({key, n}) => key + ' · ' + format(n) + ' 件')
    .on('mouseenter.period focus.period', d => inspectPeriod(d.key))
    .on('mouseleave.period blur.period', () => inspectPeriod());
  svgButton(marks, d => pinPeriod(d.key));
  marks.select('circle').attr('cy', d => y(d.n));
  marks.select('text').attr('y', d => y(d.n) - 13).text(d => format(d.n));
}

function tableSection(table, tag) {
  return table.selectAll(tag).data([null]).join(tag);
}

function renderMatrix(id, matrix, totals, summary) {
  const table = selection(id);
  const slots = [...periods, unknown];
  const isDistrict = id === 'heatmapDP';
  const control = isDistrict ? areaSelect : typeSelect;
  const labels = [isDistrict ? '行政區' : '案類', ...slots, '合計'];
  const heading = tableSection(table, 'thead').selectAll('tr').data([null]).join('tr');
  const headers = heading.selectAll('th').data(labels, d => d).join('th').attr('scope', 'col');
  headers.filter(d => !slots.includes(d)).text(d => d);
  headers.filter(d => slots.includes(d)).selectAll('button').data(d => [d]).join('button')
    .attr('type', 'button').attr('aria-pressed', d => String(d === selectedPeriod))
    .attr('data-period', d => d).text(d => d).on('click.select', d => pinPeriod(d));

  const {shade} = useBands(Object.values(matrix).flatMap(Object.values));
  const rows = Object.entries(matrix).map(([label, counts]) => ({label, counts, n: totals[label]}));
  const body = tableSection(table, 'tbody').selectAll('tr').data(rows, d => d.label).join('tr')
    .attr('data-area', d => isDistrict ? d.label : null);
  const buttons = body.selectAll('th').data(d => [d]).join('th').attr('scope', 'row')
    .selectAll('button').data(d => [d]).join('button').attr('type', 'button')
    .attr('data-row', d => d.label).attr('aria-pressed', d => String(control.value === d.label))
    .text(d => d.label).on('click.select', function ({label}) {
      toggle(control, label);
      this.focus({preventScroll: true});
    });
  if (isDistrict) inspectAreas(buttons, d => d.label);
  function cells(row, tinted) {
    row.selectAll('td').data(d => [...slots.map(key => ({key, n: d.counts[key]})), {key: '', n: d.n}],
      d => d.key).join('td').attr('data-period', d => d.key || null)
      .style('background-color', d => tinted && d.key ? shade(d.n).fill : null)
      .style('color', d => tinted && d.key ? shade(d.n).ink : null)
      .text(d => format(d.n));
  }
  cells(body, true);
  const foot = tableSection(table, 'tfoot').selectAll('tr')
    .data([{label: '合計', counts: summary.byPeriod, n: summary.total}]).join('tr');
  foot.selectAll('th').data(d => [d.label]).join('th').attr('scope', 'row').text(d => d);
  cells(foot, false);
}

function renderCalendar(summary) {
  const table = selection('calendar');
  const head = tableSection(table, 'thead').selectAll('tr').data([null]).join('tr');
  const months = d3.range(1, 13);
  head.selectAll('th').data(['年份', ...months.map(m => m + '月'), '合計']).join('th')
    .attr('scope', 'col').text(d => d);
  const {shade} = useBands(Object.values(summary.months), threshold);
  const rows = tableSection(table, 'tbody').selectAll('tr').data(entries(summary.years), d => d.key).join('tr');
  rows.selectAll('th').data(d => [d.key]).join('th').attr('scope', 'row').text(d => d);

  const cells = rows.selectAll('td').data(({key: year, n: total}) => [
    ...months.map(m => {
      const key = year + '-' + String(m).padStart(2, '0');
      return {key, n: summary.months[key]};
    }),
    {key: '', n: total}
  ], d => d.key).join('td').attr('aria-label', d => d.key && !d.n
    ? d.n === undefined ? '篩選範圍外' : '未公開或無資料' : null);
  cells.selectAll('span').data(d => !d.key || d.n === 0 ? [d] : []).join('span')
    .text(d => format(d.n));
  cells.selectAll('button').data(d => d.key && d.n ? [d] : [], d => d.key).join('button')
    .attr('type', 'button').attr('data-month', d => d.key)
    .attr('aria-label', ({key, n}) => key + ' · 公開 ' + format(n) + ' 件')
    .style('color', d => shade(d.n).ink).style('background-color', d => shade(d.n).fill)
    .text(d => format(d.n))
    .on('click.select', ({key}) => {
      chooseYear(key);
      $('zoomOut').focus();
    });
}

function most(counts) {
  const entries = Object.entries(counts).filter(([name]) => name !== unknown);
  const n = d3.max(entries, ([, value]) => value);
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
  if (d3?.version !== '5.16.0') throw Error('需要本機隨附的 D3.js 5.16.0。');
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
  const hint = published ? '請確認 D3.js、summary.json 與 Taipei.json 均可讀取。'
    : '請用 HTTP 伺服器開啟，確認 D3.js、六份 CSV 與 Taipei.json 均可讀取。';
  $('loading').textContent = '資料載入失敗。' + hint + error.message;
  $('loading').setAttribute('role', 'alert');
  $('retry').hidden = false;
  $('retry').onclick = () => location.reload();
});
