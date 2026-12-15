export const COLUMNS = ['id', 'position', 'team', 'height_cm', 'pts', 'reb', 'ast',
  'age', 'gp', 'draft_number', 'umapX', 'umapY'];

export const VIEWS = {
  embedding: {x: 'umapX', y: 'umapY', xLabel: '示意座標 X', yLabel: '示意座標 Y'},
  size: {x: 'height_cm', y: 'pts', xLabel: '身高（cm）', yLabel: '場均得分'},
};

export const HISTOGRAMS = [
  {key: 'pts', label: '場均得分', color: 'coral'},
  {key: 'reb', label: '場均籃板', color: 'mint'},
  {key: 'ast', label: '場均助攻', color: 'blue'},
  {key: 'age', label: '年齡', color: 'neutral'},
  {key: 'gp', label: '出賽場次', color: 'neutral'},
  {key: 'draft_number', label: '選秀順位（0 為落選）', color: 'neutral'},
];

const LIMITS = {
  height_cm: [120, 260], pts: [0, 100], reb: [0, 50], ast: [0, 50],
  age: [16, 65], gp: [0, 100], draft_number: [0, 100],
  umapX: [-1e6, 1e6], umapY: [-1e6, 1e6],
};
const discrete = new Set(['age', 'gp', 'draft_number']);
export const MAX_BYTES = 512 * 1024;
export const MAX_ROWS = 1000;

export function parseRows(rows) {
  const [rawHeader, ...data] = rows;
  const header = rawHeader?.map((column, i) => (i ? column : column.replace(/^\uFEFF/, '')).trim());
  if (!header || header.length !== COLUMNS.length || new Set(header).size !== COLUMNS.length ||
    COLUMNS.some(key => !header.includes(key))) {
    throw Error('欄位名稱不符合範例。請下載範例 CSV，保留全部欄名。');
  }
  const idx = Object.fromEntries(header.map((key, i) => [key, i]));
  const ids = new Set();
  const records = data.flatMap((cells, i) => {
    if (cells.every(cell => !cell.trim())) return [];
    const where = '第 ' + (i + 2) + ' 列';
    if (cells.length !== header.length) throw Error(where + '的欄數不符。');
    const get = key => cells[idx[key]].trim();
    const id = get('id'), position = get('position'), team = get('team');
    if (!id || id.length > 48 || ids.has(id)) throw Error(where + '的 ID 空白、過長或重複。');
    if (!['G', 'F', 'C'].includes(position)) throw Error(where + '的位置需為 G、F 或 C。');
    if (!team || team.length > 36) throw Error(where + '的球隊代號空白或過長。');
    ids.add(id);
    const fields = {};
    for (const [key, [min, max]] of Object.entries(LIMITS)) {
      const raw = get(key);
      const num = Number(raw);
      if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(num) ||
        num < min || num > max || (discrete.has(key) && !Number.isInteger(num))) {
        throw Error(where + '的 ' + key + ' 不在允許範圍。');
      }
      fields[key] = num;
    }
    return [{id, position, team, ...fields}];
  });
  if (!records.length || records.length > MAX_ROWS) throw Error('CSV 需要 1–1,000 筆球員季資料。');
  return records;
}

export function orderedRange(a, b) {
  if (![a, b].every(Number.isFinite)) throw Error('範圍需要兩個數字。');
  return a <= b ? [a, b] : [b, a];
}

export function selectRows(records, state) {
  function inside(value, bounds) {
    const epsilon = 1e-9 * Math.max(1, Math.abs(value), ...bounds.map(Math.abs));
    return value >= bounds[0] - epsilon && value <= bounds[1] + epsilon;
  }
  const axes = VIEWS[state.mode || 'embedding'];
  return records.filter(row => {
    if (state.position && state.position !== row.position) return false;
    if (state.team && state.team !== row.team) return false;
    if (state.scatter && (!inside(row[axes.x], state.scatter.x) || !inside(row[axes.y], state.scatter.y))) {
      return false;
    }
    return Object.entries(state.ranges || {}).every(([key, bounds]) => inside(row[key], bounds));
  });
}

export function summarize(records, selected) {
  const teams = new Map();
  for (const row of records) {
    if (!teams.has(row.team)) teams.set(row.team, {name: row.team, total: 0, selected: 0});
    teams.get(row.team).total++;
  }
  const positions = {G: 0, F: 0, C: 0};
  const sum = {pts: 0, reb: 0, ast: 0};
  for (const row of selected) {
    teams.get(row.team).selected++;
    positions[row.position]++;
    for (const key of Object.keys(sum)) sum[key] += row[key];
  }
  const means = Object.fromEntries(Object.entries(sum).map(([key, value]) =>
    [key, selected.length ? value / selected.length : null]));
  return {count: selected.length, total: records.length, means, positions,
    teams: [...teams.values()].sort((a, b) => b.selected - a.selected || a.name.localeCompare(b.name, 'zh-Hant'))};
}

export function pointEncoding(row, maxima) {
  const values = ['pts', 'reb', 'ast'].map(key => row[key] / (maxima[key] || 1));
  const strongest = values.indexOf(Math.max(...values));
  return {dominant: ['pts', 'reb', 'ast'][strongest], strength: values.reduce((sum, n) => sum + n, 0)};
}
