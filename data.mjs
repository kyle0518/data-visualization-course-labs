// Shared by the browser and the dependency-free Node tests.
export const sources = [
  '臺北市自行車竊盜點位資訊-UTF8.csv',
  '臺北市住宅竊盜點位資訊-UTF8.csv',
  '臺北市汽車竊盜點位資訊-UTF8.csv',
  '臺北市機車竊盜點位資訊-UTF8.csv',
  '臺北市街頭隨機強盜案件點位資訊.csv',
  '臺北市街頭隨機搶奪案件點位資訊.csv',
];

export const periods = Array.from({length: 12}, (_, i) => {
  const hour = n => String(n).padStart(2, '0');
  return hour(i * 2) + '–' + hour(i * 2 + 2);
});
export const unknown = '未分類';

export function readCSV(text) {
  // Commas and line breaks in quoted fields are data, not separators.
  const lines = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(field.trim());
      field = '';
      if (c !== ',') {
        if (row.some(Boolean)) lines.push(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else {
      field += c;
    }
  }
  if (quoted) throw Error('CSV 引號未結束');
  row.push(field.trim());
  if (row.some(Boolean)) lines.push(row);
  const headers = lines.shift() || [];
  const fields = ['發生日期', '案類', '發生地點', '發生時段'];
  if (fields.some(key => !headers.includes(key))) throw Error('CSV 缺少必要欄位');
  const columns = fields.map(key => headers.indexOf(key));
  return lines.map(values => columns.map(i => values[i] || ''));
}

export function rocDate(value) {
  // This snapshot uses ROC YYYMMDD. A six-digit typo must not become 1922.
  if (!/^\d{7}$/.test(value)) return null;
  const year = 1911 + Number(value.slice(0, -4));
  const date = year + '-' + value.slice(-4, -2) + '-' + value.slice(-2);
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
}

export function midpointPeriod(value) {
  const match = /^(\d{1,2})\s*[-~～]\s*(\d{1,2})$/.exec(value);
  if (!match) return unknown;
  const start = Number(match[1]), end = Number(match[2]);
  if (start >= 24 || end > 24 || start === end) return unknown;
  const duration = end > start ? end - start : end + 24 - start;
  const midpoint = (start + duration / 2) % 24;
  return periods[Math.floor(midpoint / 2)];
}

export function prepare(csvFiles, districts) {
  const records = [];
  let rejected = 0;
  for (const text of csvFiles) {
    for (const [rawDate, type, address, interval] of readCSV(text)) {
      const date = rocDate(rawDate);
      if (!date || !type) {
        rejected++;
        continue;
      }
      const district = districts.find(name => address.includes(name)) || unknown;
      records.push({date, type, district, period: midpointPeriod(interval)});
    }
  }
  if (!records.length) throw Error('沒有可用資料');
  const dates = [...new Set(records.map(r => r.date))].sort();
  const types = [...new Set(records.map(r => r.type))];
  const areas = records.some(r => r.district === unknown) ? [...districts, unknown] : districts;
  return {records, types, areas, rejected, min: dates[0], max: dates.at(-1)};
}

function zeros(labels) {
  return Object.fromEntries(labels.map(label => [label, 0]));
}

export function summarize(data, {from, to, type = '', district = ''}) {
  if (!from || !to || from > to || from < data.min || to > data.max) {
    throw RangeError('請選擇資料範圍內的日期，且起日不能晚於迄日。');
  }
  const slots = [...periods, unknown];
  const matrix = labels => Object.fromEntries(labels.map(label => [label, zeros(slots)]));
  const areaHours = matrix(data.areas), typeHours = matrix(data.types);
  const byArea = zeros(data.areas), byType = zeros(data.types), byPeriod = zeros(slots);
  const years = {};
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    years[year] = 0;
  }
  let total = 0;
  for (const r of data.records) {
    if (r.date < from || r.date > to || (type && r.type !== type)
        || (district && r.district !== district)) continue;
    total++;
    byArea[r.district]++;
    byType[r.type]++;
    byPeriod[r.period]++;
    areaHours[r.district][r.period]++;
    typeHours[r.type][r.period]++;
    years[r.date.slice(0, 4)]++;
  }
  return {total, byArea, byType, byPeriod, areaHours, typeHours, years};
}

export function reportCSV(summary, filters) {
  const rows = [['起日', '迄日', '案類', '行政區', '件數', ...periods, unknown]];
  for (const [area, counts] of Object.entries(summary.areaHours)) {
    if (filters.district && area !== filters.district) continue;
    rows.push([filters.from, filters.to, filters.type || '全部', area,
      summary.byArea[area], ...periods.map(p => counts[p]), counts[unknown]]);
  }
  function quote(value) {
    const text = String(value);
    const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
}
