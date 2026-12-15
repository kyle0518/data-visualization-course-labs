// Local-only source readers. Never included in the public Pages artifact.
import {periods, unknown} from './aggregate.mjs';
export * from './aggregate.mjs';
export const sources = [
  '臺北市自行車竊盜點位資訊-UTF8.csv',
  '臺北市住宅竊盜點位資訊-UTF8.csv',
  '臺北市汽車竊盜點位資訊-UTF8.csv',
  '臺北市機車竊盜點位資訊-UTF8.csv',
  '臺北市街頭隨機強盜案件點位資訊.csv',
  '臺北市街頭隨機搶奪案件點位資訊.csv',
];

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
  return {records, types, areas, rejected, count: records.length, min: dates[0], max: dates.at(-1)};
}
