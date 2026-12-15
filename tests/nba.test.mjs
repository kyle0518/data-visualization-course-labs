import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {orderedRange, parseRows, pointEncoding, selectRows, summarize} from '../labs/nba-explorer/model.mjs';

const require = createRequire(import.meta.url);
const d3 = require('../vendor/d3.v5.16.0.min.js');
const fixture = new URL('../labs/nba-explorer/sample.csv', import.meta.url);
const raw = readFileSync(fixture, 'utf8');
const rows = parseRows(d3.csvParseRows(raw));
const ids = selected => selected.map(row => row.id);

test('the nine fictional players reproduce the linked scatter, histogram, and position example', () => {
  const scatter = {x: orderedRange(205, 190), y: [17, 23]};
  const selected = selectRows(rows, {mode: 'size', scatter});
  assert.deepEqual(ids(selected), ['G02', 'F01', 'F02']);
  const view = summarize(rows, selected);
  assert.deepEqual(view.positions, {G: 1, F: 2, C: 0});
  assert.equal(view.means.pts, 61 / 3);
  assert.equal(view.means.ast, 16 / 3);
  assert.equal(view.teams.reduce((n, team) => n + team.selected, 0), 3);
  const forwards = selectRows(rows, {mode: 'size', scatter, position: 'F'});
  assert.deepEqual(ids(forwards), ['F01', 'F02']);
  assert.equal(summarize(rows, forwards).means.pts, 20);
  assert.deepEqual(ids(selectRows(rows, {mode: 'size', scatter, position: 'F', ranges: {pts: [20, 23]}})), ['F02']);
  const empty = summarize(rows, selectRows(rows, {mode: 'size', scatter, position: 'C'}));
  assert.equal(empty.count, 0);
  assert.equal(empty.means.pts, null);
  assert.equal(selectRows(rows, {}).length, 9);
});

test('synthetic coordinates and dominant statistics are encoded independently of filter state', () => {
  const embedding = selectRows(rows, {mode: 'embedding', scatter: {x: [-3, -1], y: [0, 2.2]}});
  assert.deepEqual(ids(embedding), ['G01', 'G02', 'G03']);
  assert.equal(pointEncoding(rows[1], {pts:24, reb:12, ast:8}).dominant, 'ast');
  assert.equal(pointEncoding(rows[7], {pts:24, reb:12, ast:8}).dominant, 'reb');
  assert.equal(pointEncoding({...rows[0], pts:0, reb:0, ast:0}, {}).strength, 0);
});

test('local import validates headers, finite ranges, positions, and unique player keys', () => {
  assert.throws(() => parseRows(d3.csvParseRows(raw.replace('height_cm','height'))), /欄位/);
  assert.throws(() => parseRows(d3.csvParseRows(raw.replace('192,21','192,Infinity'))), /pts/);
  assert.throws(() => parseRows(d3.csvParseRows(raw.replace('G02,G','G02,X'))), /位置/);
  assert.throws(() => parseRows(d3.csvParseRows(raw.replace('G02,G','G01,G'))), /ID/);
  assert.throws(() => parseRows(d3.csvParseRows(raw.split('\n')[0])), /需要/);
  assert.deepEqual(parseRows(d3.csvParseRows('\uFEFF' + raw)), rows);
});
