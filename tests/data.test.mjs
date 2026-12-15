import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {sources, readCSV, prepare, summarize, midpointPeriod, rocDate, reportCSV, unknown} from '../data.mjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const districts = JSON.parse(read('Taipei.json')).features.map(f => f.properties.TNAME);
const data = prepare(sources.map(read), districts);
const range = {from: data.min, to: data.max};
const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);

test('report the ambiguous date separately and preserve the two earliest years', () => {
  assert.equal(data.records.length, 8773);
  assert.equal(data.rejected, 1);
  assert.deepEqual(range, {from: '2013-12-19', to: '2022-11-27'});
  assert.equal(data.areas.length, 12);
  const s = summarize(data, range);
  assert.deepEqual(Object.values(s.years), [1, 1, 1176, 1140, 1020, 1703, 1219, 938, 907, 668]);
  assert.equal(s.byArea['萬華區'], 1090);
  assert.equal(s.byType['機車竊盜'], 1947);
  assert.equal(s.byPeriod[unknown], 2);
});

test('two-hour midpoint bins handle midnight and mark malformed source intervals', () => {
  assert.equal(midpointPeriod('23~01'), '00–02');
  assert.equal(midpointPeriod('22~24'), '22–24');
  assert.equal(midpointPeriod('06~8'), '06–08');
  assert.equal(midpointPeriod('11-13'), '12–14');
  assert.equal(midpointPeriod('00-002'), unknown);
  assert.equal(midpointPeriod('04~60'), unknown);
});

test('quoted data, invalid dates and unmapped rows are explicit', () => {
  const header = '\uFEFF案類,發生時段,發生日期,發生地點,備註\r\n';
  const rows = '測試,23~01,1090229,"新,地點","第一行\n第二行 ""備註"""\r\n測試,00~02,1100229,中山區,';
  const sample = prepare([header + rows], districts);
  assert.equal(rocDate('1090229'), '2020-02-29');
  assert.equal(rocDate('1100229'), null);
  assert.equal(rocDate('110420'), null);
  assert.equal(sample.rejected, 1);
  assert.equal(sample.records[0].district, unknown);
  assert.throws(() => readCSV('日期,案類'), /必要欄位/);
  assert.throws(() => readCSV(header + '"'), /引號/);
});

test('date, category and district filters compose; CSV totals agree', () => {
  const filters = {from: '2018-01-01', to: '2018-12-31', type: '自行車竊盜', district: '大安區'};
  const s = summarize(data, filters);
  assert.equal(s.total, 59);
  assert.equal(s.byArea['大安區'], 59);
  assert.equal(s.byType['自行車竊盜'], 59);
  assert.equal(sum(s.byPeriod), 59);
  const rows = reportCSV(s, filters).split('\r\n');
  assert.equal(rows.length, 2);
  assert.match(rows[1], /"自行車竊盜","大安區","59"/);
});

test('inclusive dates, empty sets and reversed ranges', () => {
  const day = {from: data.min, to: data.min};
  assert.equal(summarize(data, day).total, 1);
  const empty = summarize(data, {...day, type: '搶奪'});
  assert.equal(empty.total, 0);
  assert.ok(Object.values(empty.areaHours).every(row => sum(row) === 0));
  assert.throws(() => summarize(data, {from: data.max, to: data.min}), RangeError);
});

test('all category and district combinations conserve counts across every view', () => {
  for (const type of ['', ...data.types]) {
    for (const district of ['', ...data.areas]) {
      const s = summarize(data, {...range, type, district});
      for (const counts of [s.byArea, s.byType, s.byPeriod, s.years]) {
        assert.equal(sum(counts), s.total);
      }
      for (const [label, row] of Object.entries(s.areaHours)) assert.equal(sum(row), s.byArea[label]);
      for (const [label, row] of Object.entries(s.typeHours)) assert.equal(sum(row), s.byType[label]);
    }
  }
});

test('local monthly detail and context comparisons keep separate denominators', () => {
  const filters = {from: '2018-01-01', to: '2018-12-31', type: '自行車竊盜', district: '大安區'};
  const view = summarize(data, filters);
  assert.deepEqual(Object.values(view.months), [1, 3, 2, 4, 10, 3, 3, 7, 8, 5, 9, 4]);
  assert.equal(sum(view.compareArea), 312);
  assert.equal(sum(view.compareType), 213);
  assert.equal(view.compareArea['中山區'], 36);
  assert.equal(view.compareType['住宅竊盜'], 54);
  assert.equal(sum(view.months), 59);
  const selected = summarize(data, {...filters, from: '2018-05-01', to: '2018-05-31'});
  assert.deepEqual(selected.months, {'2018-05': 10});
  assert.throws(() => summarize(data, {...filters, from: '2018-02-30'}));
});

test('legend intervals have neither gaps nor overlap, even for empty selections', async () => {
  const {countBands} = await import('../aggregate.mjs');
  for (const max of [0, 1, 2, 3, 4, 5, 6, 21, 1090]) {
    const bands = countBands(max);
    assert.equal(bands[0].low, 0);
    assert.equal(bands[0].high, 0);
    assert.equal(bands.at(-1).high, max);
    for (let n = 0; n <= max; n++) {
      assert.equal(bands.filter(b => b.low <= n && n <= b.high).length, 1);
    }
  }
});

test('public legend has separate no-value and releasable bands', async () => {
  const {countBands} = await import('../aggregate.mjs');
  for (const max of [0, 5, 6, 7, 705]) {
    const bands = countBands(max, 5);
    assert.equal(bands[0].high, 0);
    assert.equal(bands.at(-1).high, max);
    if (max) assert.equal(bands[1].low, 5);
    assert.ok(bands.every((band, i) => !i || band.low >= 5));
  }
});
