export const periods = Array.from({length: 12}, (_, i) => {
  const hour = n => String(n).padStart(2, '0');
  return hour(i * 2) + '–' + hour(i * 2 + 2);
});
export const unknown = '未分類';

// Stable IDs in the exported snapshot. An unrecognized category or district
// must be reviewed before publishing, never copied from arbitrary CSV text.
export const categories = ['自行車竊盜', '住宅竊盜', '汽車竊盜', '機車竊盜', '強盜', '搶奪'];
export const districts = ['北投區', '士林區', '內湖區', '中山區', '大同區', '松山區',
  '南港區', '中正區', '信義區', '萬華區', '大安區', '文山區'];

// A single release cube. No row-level dates, time slices, true totals or
// marginal tables: every public view derives from these same surviving cells.
export const threshold = 5;

export function fromSnapshot(snapshot) {
  const {version, minimum, groups} = snapshot;
  if (Object.keys(snapshot).sort().join() !== 'groups,minimum,version' || version !== 2
      || minimum !== threshold || !Array.isArray(groups) || !groups.length) {
    throw Error('月報資料格式不符');
  }
  let count = 0;
  const seen = new Set();
  const records = groups.map(group => {
    if (!Array.isArray(group) || group.length !== 4 || !group.every(Number.isSafeInteger)) {
      throw Error('月報欄位格式不符');
    }
    const [month, type, area, n] = group;
    const key = group.slice(0, 3).join(',');
    const date = String(month).slice(0, 4) + '-' + String(month).slice(4);
    if (!/^[12][0-9]{3}-(0[1-9]|1[0-2])$/.test(date) || !categories[type]
        || !districts[area] || n < threshold || seen.has(key)) throw Error('月報資料超出範圍');
    seen.add(key);
    count += n;
    if (!Number.isSafeInteger(count)) throw Error('彙整總數超出範圍');
    return {date, type: categories[type], district: districts[area], count: n};
  });
  const dates = records.map(r => r.date).sort();
  return {records, types: categories, areas: districts, monthlyOnly: true,
    count, min: dates[0], max: dates.at(-1)};
}

function zeros(labels) {
  return Object.fromEntries(labels.map(label => [label, 0]));
}

export function summarize(data, {from, to, type = '', district = ''}) {
  const valid = value => {
    if (data.monthlyOnly) return /^[12][0-9]{3}-(0[1-9]|1[0-2])$/.test(value);
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (!valid(from) || !valid(to) || from > to || from < data.min || to > data.max) {
    throw RangeError(data.monthlyOnly ? '請選擇範圍內的月份（YYYY-MM），起月不可晚於迄月。'
      : '請選擇資料範圍內的日期，且起日不能晚於迄日。');
  }
  const slots = data.monthlyOnly ? [] : [...periods, unknown];
  const matrix = labels => Object.fromEntries(labels.map(label => [label, zeros(slots)]));
  const areaHours = matrix(data.areas), typeHours = matrix(data.types);
  const byArea = zeros(data.areas), byType = zeros(data.types), byPeriod = zeros(slots);
  // Keep each selector useful after filtering: the map compares districts for
  // this date/type; category bars compare types for this date/district.
  const compareArea = zeros(data.areas), compareType = zeros(data.types);
  const years = {}, months = {};
  for (let m = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1;
       m < Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7)); m++) {
    months[Math.floor(m / 12) + '-' + String(m % 12 + 1).padStart(2, '0')] = 0;
  }
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    years[year] = 0;
  }
  let total = 0;
  for (const r of data.records) {
    if (r.date < from || r.date > to) continue;
    const n = r.count ?? 1;
    const inArea = !district || r.district === district;
    const inType = !type || r.type === type;
    if (inType) compareArea[r.district] += n;
    if (inArea) compareType[r.type] += n;
    if (!inArea || !inType) continue;
    total += n;
    byArea[r.district] += n;
    byType[r.type] += n;
    if (!data.monthlyOnly) {
      byPeriod[r.period] += n;
      areaHours[r.district][r.period] += n;
      typeHours[r.type][r.period] += n;
    }
    years[r.date.slice(0, 4)] += n;
    months[r.date.slice(0, 7)] += n;
  }
  return {total, byArea, byType, byPeriod, areaHours, typeHours, years, months,
    compareArea, compareType, monthlyOnly: Boolean(data.monthlyOnly)};
}

export function reportCSV(summary, filters) {
  const rows = [summary.monthlyOnly
    ? ['起月', '迄月', '案類', '行政區', '已公開件數（每月各區各案類至少 5 件）']
    : ['起日', '迄日', '案類', '行政區', '件數', ...periods, unknown]];
  for (const [area, counts] of Object.entries(summary.areaHours)) {
    if (filters.district && area !== filters.district) continue;
    const n = summary.byArea[area];
    if (summary.monthlyOnly && !n) continue;
    rows.push([filters.from, filters.to, filters.type || '全部', area, n,
      ...(summary.monthlyOnly ? [] : [...periods.map(p => counts[p]), counts[unknown]])]);
  }
  function quote(value) {
    const text = String(value);
    const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
}

// Integer breakpoints: every possible count has exactly one named colour,
// including the all-zero and tiny-sample cases.
export function countBands(max, minimum = 1) {
  const colors = ['#e9eff2', '#c2e7de', '#87cfc7', '#45aaa9', '#1e738a', '#183f65'];
  const span = Math.max(0, max - minimum + 1);
  const levels = Math.min(5, span);
  const bands = [{low: 0, high: 0, fill: colors[0], ink: '#112f48'}];
  for (let i = 1; i <= levels; i++) {
    const index = Math.ceil(i * 5 / levels);
    bands.push({low: i === 1 ? minimum : bands.at(-1).high + 1,
      high: minimum - 1 + Math.ceil(span * i / levels),
      fill: colors[index], ink: index >= 4 ? '#fff' : '#0b2636'});
  }
  return bands;
}
