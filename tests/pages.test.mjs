import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {districts, fromSnapshot, prepare, sources, summarize} from '../data.mjs';

test('the public static build carries only numeric counts and district boundaries', t => {
  const root = new URL('../', import.meta.url);
  const temporary = mkdtempSync(join(tmpdir(), 'taipei-pages-'));
  t.after(() => rmSync(temporary, {recursive: true, force: true}));
  const dest = join(temporary, 'dist');
  execFileSync(process.execPath, ['build-pages.mjs', dest], {cwd: root});
  const read = name => readFileSync(join(dest, name), 'utf8');
  assert.deepEqual(readdirSync(dest).sort(),
    ['Taipei.json', 'data.mjs', 'index.html', 'main.js', 'styles.css', 'summary.json']);
  assert.match(read('index.html'), /<html [^>]*data-summary>/);
  const snapshot = JSON.parse(read('summary.json'));
  assert.deepEqual(Object.keys(snapshot).sort(), ['groups', 'rejected', 'version']);
  assert.equal(snapshot.groups.length, 8588);
  assert.ok(snapshot.groups.every(group => group.length === 5 && group.every(Number.isSafeInteger)));
  assert.equal(new Set(snapshot.groups.map(group => group.slice(0, 4).join(','))).size, 8588);
  for (const feature of JSON.parse(read('Taipei.json')).features) {
    assert.deepEqual(Object.keys(feature.properties), ['TNAME']);
    assert.ok(districts.includes(feature.properties.TNAME));
    assert.equal(feature.geometry.type, 'Polygon');
  }
  const raw = prepare(sources.map(name => readFileSync(new URL(name, root), 'utf8')), districts);
  const published = fromSnapshot(snapshot);
  assert.equal(published.count, 8773);
  assert.equal(published.rejected, 1);
  const ranges = [[raw.min, raw.max], ['2018-01-01', '2018-12-31'], ['2018-06-30', '2019-03-05']];
  for (const [from, to] of ranges) {
    for (const type of ['', ...raw.types]) {
      for (const district of ['', ...raw.areas]) {
        const filters = {from, to, type, district};
        assert.deepEqual(summarize(published, filters), summarize(raw, filters));
      }
    }
  }
});

test('malformed snapshots cannot inject new fields or silently corrupt counts', () => {
  const sample = {version: 1, rejected: 0, groups: [[18000, 0, 0, 0, 2]]};
  assert.equal(fromSnapshot(sample).count, 2);
  for (const group of [[18000, 0, 0, 0, -1], [18000, 0, -1, 0, 2], [18000, 99, 0, 0, 2],
                       [18000, 0, 0, 0, 2, 'other'], [18000, 0, 0, 'free text', 2]]) {
    assert.throws(() => fromSnapshot({...sample, groups: [group]}));
  }
});
