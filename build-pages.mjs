// A Pages artifact contains counts, not the address-level input files.
import {copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {categories, districts, fromSnapshot, periods, prepare, sources, unknown} from './data.mjs';

const read = name => readFileSync(name, 'utf8');
const output = process.argv[2] || 'dist';
const slots = [...periods, unknown];
const data = prepare(sources.map(read), districts);
const grouped = new Map();
for (const {date, type, district, period} of data.records) {
  const key = [
    Date.parse(date + 'T00:00:00Z') / 86400000,
    categories.indexOf(type), districts.indexOf(district), slots.indexOf(period),
  ];
  if (key.includes(-1)) throw Error('Unknown label; review it before publishing');
  const id = key.join(',');
  const entry = grouped.get(id) ?? [...key, 0];
  entry[4]++;
  grouped.set(id, entry);
}
const snapshot = {version: 1, rejected: data.rejected, groups: [...grouped.values()]};
if (fromSnapshot(snapshot).count !== data.count) throw Error('Aggregate total mismatch');

// Publish only district polygons and the name required by the map.
const features = JSON.parse(read('Taipei.json')).features.map(({properties, geometry}) => {
  const name = properties.TNAME;
  if (!districts.includes(name) || geometry.type !== 'Polygon') throw Error('Unexpected boundary');
  const coordinates = geometry.coordinates.map(ring => ring.map(([x, y]) => {
    if (![x, y].every(Number.isFinite)) throw Error('Invalid polygon');
    return [x, y];
  }));
  return {type: 'Feature', properties: {TNAME: name}, geometry: {type: 'Polygon', coordinates}};
});
if (new Set(features.map(f => f.properties.TNAME)).size !== districts.length) {
  throw Error('Incomplete district map');
}

const html = read('index.html').replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-summary>');
if (!html.includes(' data-summary>')) throw Error('Could not select the aggregate data source');
mkdirSync(output); // Fail if the destination exists: never bundle stale data.
for (const file of ['styles.css', 'main.js', 'data.mjs']) {
  if (!lstatSync(file).isFile()) throw Error('Not a regular file: ' + file);
  copyFileSync(file, join(output, file));
}
writeFileSync(join(output, 'index.html'), html);
writeFileSync(join(output, 'Taipei.json'), JSON.stringify({type: 'FeatureCollection', features}));
writeFileSync(join(output, 'summary.json'), JSON.stringify(snapshot));
console.log(output + ': ' + data.count + ' cases in ' + grouped.size + ' groups, no source CSVs');
