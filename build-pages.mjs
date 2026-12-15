// A Pages artifact contains counts, not the address-level input files.
import {copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {categories, districts, fromSnapshot, threshold, prepare, sources} from './data.mjs';

const read = name => readFileSync(name, 'utf8');
const output = process.argv[2] || 'dist';
const data = prepare(sources.map(read), districts);
const grouped = new Map();
for (const {date, type, district} of data.records) {
  const key = [Number(date.slice(0, 7).replace('-', '')), categories.indexOf(type), districts.indexOf(district)];
  if (key.includes(-1)) throw Error('Unknown label; review it before publishing');
  const id = key.join(',');
  const entry = grouped.get(id) ?? [...key, 0];
  entry[3]++;
  grouped.set(id, entry);
}
// Release only a single, disjoint set of month × category × district cells.
// Never include counts of omitted cells, true margins, or original row order.
const groups = [...grouped.values()].filter(g => g[3] >= threshold)
  .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
const snapshot = {version: 2, minimum: threshold, groups};
const publicData = fromSnapshot(snapshot);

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
if (features.length !== districts.length || new Set(features.map(f => f.properties.TNAME)).size !== districts.length) {
  throw Error('Incomplete district map');
}

const html = read('index.html').replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-summary>');
if (!html.includes(' data-summary>')) throw Error('Could not select the aggregate data source');
mkdirSync(output); // Fail if the destination exists: never bundle stale data.
for (const file of ['styles.css', 'main.js', 'aggregate.mjs']) {
  if (!lstatSync(file).isFile()) throw Error('Not a regular file: ' + file);
  copyFileSync(file, join(output, file));
}
mkdirSync(join(output, 'vendor'));
for (const file of ['d3.v5.16.0.min.js', 'd3-v5.16.0.LICENSE.txt']) {
  const source = join('vendor', file);
  if (!lstatSync(source).isFile()) throw Error('Not a regular file: ' + source);
  copyFileSync(source, join(output, source));
}
writeFileSync(join(output, 'index.html'), html);
writeFileSync(join(output, 'Taipei.json'), JSON.stringify({type: 'FeatureCollection', features}));
writeFileSync(join(output, 'summary.json'), JSON.stringify(snapshot));
console.log(output + ': ' + publicData.count + ' published counts in ' + groups.length
  + ' monthly cells (minimum ' + threshold + '); no source CSVs');
