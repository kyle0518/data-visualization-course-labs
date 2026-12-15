import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {categories, districts, fromSnapshot, prepare, sources, summarize, reportCSV} from '../data.mjs';

const root = new URL('../', import.meta.url);

test('Pages: only disjoint monthly cells >=5 and district boundaries, never true margins', t => {
  const temporary = mkdtempSync(join(tmpdir(), 'taipei-pages-'));
  t.after(() => rmSync(temporary, {recursive: true, force: true}));
  const dest = join(temporary, 'dist');
  execFileSync(process.execPath, ['build-pages.mjs', dest], {cwd: root});
  const read = name => readFileSync(join(dest, name), 'utf8');
  assert.deepEqual(readdirSync(dest).sort(),
    ['Taipei.json', 'aggregate.mjs', 'index.html', 'main.js', 'styles.css', 'summary.json', 'vendor']);
  assert.deepEqual(readdirSync(join(dest, 'vendor')).sort(), ['d3-v5.16.0.LICENSE.txt', 'd3.v5.16.0.min.js']);
  assert.match(read('index.html'), /<html [^>]*data-summary>/);
  for (const file of ['vendor/d3.v5.16.0.min.js', 'vendor/d3-v5.16.0.LICENSE.txt']) {
    assert.deepEqual(readFileSync(join(dest, file)), readFileSync(new URL(file, root)));
  }
  for (const name of ['index.html', 'main.js', 'aggregate.mjs', 'styles.css']) {
    assert.doesNotMatch(read(name), /發生地點|點位資訊|8,77[34]|8,588/);
  }
  const snapshot = JSON.parse(read('summary.json'));
  assert.deepEqual(Object.keys(snapshot).sort(), ['groups', 'minimum', 'version']);
  assert.equal(snapshot.minimum, 5);
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.groups.length, 570);
  assert.ok(snapshot.groups.every(group => group.length === 4 && group.every(Number.isSafeInteger)
    && group[3] >= 5 && group[0] >= 201501 && group[0] <= 202210));
  const boundaries = JSON.parse(read('Taipei.json'));
  assert.equal(boundaries.features.length, 12);
  for (const feature of boundaries.features) {
    assert.deepEqual(Object.keys(feature.properties), ['TNAME']);
    assert.ok(districts.includes(feature.properties.TNAME));
    assert.equal(feature.geometry.type, 'Polygon');
    assert.ok(feature.geometry.coordinates.flat().every(p => p.length === 2 && p.every(Number.isFinite)));
  }

  // Recount from the local records independently; no production release helper here.
  const raw = prepare(sources.map(name => readFileSync(new URL(name, root), 'utf8')), districts);
  const counts = new Map();
  for (const row of raw.records) {
    const key = [row.date.slice(0, 7), row.type, row.district].join('/');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const expected = [...counts].filter(([, n]) => n >= 5);
  const published = fromSnapshot(snapshot);
  assert.deepEqual(new Map(published.records.map(row =>
    [[row.date, row.type, row.district].join('/'), row.count])), new Map(expected));
  assert.equal(published.count, 3948);
  assert.equal(published.min, '2015-01');
  assert.equal(published.max, '2022-10');
  const ranges = [[published.min, published.max], ['2018-01', '2018-12'], ['2018-06', '2019-03']];
  for (const [from, to] of ranges) {
    for (const type of ['', ...categories]) {
      for (const district of ['', ...districts]) {
        const filters = {from, to, type, district};
        const view = summarize(published, filters);
        let total = 0;
        for (const [key, n] of expected) {
          const [month, label, area] = key.split('/');
          if (month < from || month > to || (type && type !== label) || (district && area !== district)) continue;
          total += n;
        }
        assert.equal(view.total, total);
        for (const series of [view.byType, view.byArea, view.years, view.months]) {
          assert.equal(Object.values(series).reduce((a, b) => a + b, 0), total);
          assert.ok(Object.values(series).every(n => !n || n >= 5));
        }
        assert.deepEqual(view.byPeriod, {});
        const csv = reportCSV(view, filters).split('\r\n');
        assert.equal(csv.length, 1 + Object.values(view.byArea).filter(Boolean).length);
        assert.doesNotMatch(csv.join(), /時段|未分類|00–02|20[0-9]{2}-[0-9]{2}-[0-9]{2}/);
        assert.equal(csv.slice(1).reduce((s, line) => s + Number(line.match(/"([0-9]+)"$/)[1]), 0), total);
      }
    }
  }
  assert.throws(() => summarize(published, {from: '2018-01-01', to: '2018-12'}));
});

test('D3 browser bundle and third-party license match the official 5.16.0 release', () => {
  const bundle = 'vendor/d3.v5.16.0.min.js';
  const license = 'vendor/d3-v5.16.0.LICENSE.txt';
  const hashes = {
    [bundle]: '5dbe924b3847df010f0b8572dd6ef42ea87d6370eeff72b13ea236247412a53c',
    [license]: '7a3cb0e5055874e67db9aa2d5fe26de23204fa994ffbad198901ffe9c812a717',
  };
  for (const [name, sha] of Object.entries(hashes)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(name, root))).digest('hex'), sha);
  }
  const require = createRequire(import.meta.url);
  const d3 = require('../' + bundle);
  assert.equal(d3.version, '5.16.0');
  const html = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(html, /<script defer src="vendor\/d3\.v5\.16\.0\.min\.js" integrity="sha256-Xb6SSzhH3wEPC4Vy3W70Lqh9Y3Du\/3KxPqI2JHQSpTw="><\/script>/);
});

test('Pages rejects daily snapshots, duplicate cells, undersized groups, and extra metadata', () => {
  const sample = {version: 2, minimum: 5, groups: [[201801, 0, 0, 5]]};
  assert.equal(fromSnapshot(sample).count, 5);
  for (const group of [[18000, 0, 0, 0, 2], [201813, 0, 0, 5], [201801, 0, -1, 5], [201801, 99, 0, 9],
                       [201801, 0, 0, 4], [201801, 0, 0, 'free text'], [20180101, 0, 0, 7]]) {
    assert.throws(() => fromSnapshot({...sample, groups: [group]}));
  }
  for (const changes of [{minimum: 1}, {version: 1}, {rejected: 1}, {groups: sample.groups.concat(sample.groups)}]) {
    assert.throws(() => fromSnapshot({...sample, ...changes}));
  }
});
