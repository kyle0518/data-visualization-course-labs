import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const helpers = readFileSync(new URL('../course-runtime/taipei-final/data-state.js', import.meta.url), 'utf8');
const cases = ['All', '自行車竊盜', '住宅竊盜', '汽車竊盜', '機車竊盜', '強盜', '搶奪'];
const row = (area, time, date = '1070101', type = cases[1]) =>
  ({案類: type, 發生日期: date, 發生地點: area, 發生時段: time});
const districtRegex = /[\u4e00-\u9fff]{2}區/;
const evaluate = (code, rows = []) => runInNewContext(helpers + '\nJSON.stringify(' + code + ')',
  {cases, districtRegex, rows});

test('Taipei original-derived runtime assigns wrapped, same-day and unknown clock intervals', () => {
  const values = JSON.parse(evaluate(`
    ['23~01', '23 ~ 00', '22～02', '22~24', '04~06', '24~01', '00~60', '未提供', null].map(originalHourBucket)
  `));
  assert.deepEqual(values, ['0~2', '22~24', '0~2', '22~24', '4~6', null, null, null, null]);
});

test('Taipei original-derived runtime validates fictional rows and retains defined geography counts', () => {
  const rows = [
    row('大安區合成例', '23~01'), row('大安區合成例', '00~02', '1070229'),
    row('大安區合成例', '04~60'), row('識別失敗', '00~02'),
    row('大安區合成例', '00~02', '0000101'), row('北投區合成例', '02~04', '1060101'),
    row('大安區合成例', '00~02', '1070101', '__proto__'), null,
  ];
  const result = JSON.parse(evaluate(`(() => {
    const status = processData(rows, 107);
    return {
      status, periods: Object.keys(periodCount).length, periodCount, districtCount,
      geography: dcData['大安區'][cases[1]], time: cpData[cases[1]]['0~2'],
      missing: dpcData['北投區']['0~2'][cases[1]], noUnknownCases: !Object.hasOwn(caseCount, '__proto__'),
      metrics: [Object.keys(dpData).length, Object.keys(cpData).length, districtMax, dpMax, cpMax],
    };
  })()`, rows));
  assert.deepEqual(result.status, {invalidRows: 5, unclassifiedTimes: 1});
  assert.equal(result.periods, 12);
  assert.equal(result.periodCount['0~2'], 1);
  assert.equal(result.periodCount['12~14'], 0);
  assert.equal(Object.values(result.periodCount).reduce((a, b) => a + b), 1);
  assert.equal(result.districtCount['大安區'], 2);
  assert.equal(result.districtCount['北投區'], 0);
  assert.equal(result.geography, 2);
  assert.equal(result.time, 1);
  assert.equal(result.missing, 0);
  assert.ok(result.noUnknownCases);
  assert.deepEqual(result.metrics, [12, 6, 2, 1, 1]);
});

test('Taipei original-derived runtime preserves all zero-valued bins with no rows for a year', () => {
  const values = JSON.parse(evaluate(`(() => {
    processData(rows, '107');
    return [Object.values(districtCount).every(value => value === 0), Object.keys(dpcData).length,
      Object.keys(dpcData['北投區']).length, ...Object.values(dpcData['北投區']['0~2']),
      districtMax, dpMax, cpMax];
  })()`, [row('北投區合成例', '02~04', '1060101')]));
  assert.deepEqual(values, [true, 12, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});
