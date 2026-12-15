// A Pages artifact contains counts, not the address-level input files.
import {copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {categories, districts, fromSnapshot, threshold, prepare, sources} from './data.mjs';
import {safeOriginalBoundaries, writeOriginal} from './build-original-preview.mjs';
import {replaceCourseMasthead} from './course-shell.mjs';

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

// Root is the historical renderer with synthetic records; the real Taipei
// explorer uses exactly the same disjoint thresholded cells as before.
const monthly = join(output, 'monthly');
const html = replaceCourseMasthead(read('index.html'), 'monthly')
  .replace('<html lang="zh-Hant">', '<html lang="zh-Hant" data-summary>')
  .replace('href="./course-shell.css"', 'href="../original-course.css"')
  .replaceAll('"vendor/', '"../vendor/');
if (!html.includes(' data-summary>') || !html.includes('../vendor/d3.v5.16.0.min.js')) {
  throw Error('Could not select the aggregate data source or shared D3 bundle');
}
writeOriginal(output, {navigation: true, maintained: true}); // fails if destination exists
mkdirSync(monthly);
for (const file of ['styles.css', 'main.js', 'aggregate.mjs']) {
  if (!lstatSync(file).isFile()) throw Error('Not a regular file: ' + file);
  copyFileSync(file, join(monthly, file));
}
writeFileSync(join(monthly, 'index.html'), html);
writeFileSync(join(monthly, 'Taipei.json'), safeOriginalBoundaries());
writeFileSync(join(monthly, 'summary.json'), JSON.stringify(snapshot));

// The NBA lab has its own deliberately synthetic sample; never copy an input
// directory or include the original coursework's player, team, or map files.
const lab = 'labs/nba-explorer';
mkdirSync(join(output, 'labs'));
mkdirSync(join(output, lab));
for (const name of ['index.html', 'style.css', 'app.mjs', 'model.mjs', 'sample.csv']) {
  const source = join(lab, name);
  if (!lstatSync(source).isFile() || realpathSync(source) !== resolve(source)) {
    throw Error('Lab source must be a regular in-repository file: ' + source);
  }
  if (name === 'index.html') {
    const page = replaceCourseMasthead(read(source), 'nba')
      .replace('href="../../course-shell.css"', 'href="../../original-course.css"');
    if (!page.includes('href="../../original-course.css"')) throw Error('Missing shared NBA frame');
    writeFileSync(join(output, source), page);
  } else {
    copyFileSync(source, join(output, source));
  }
}

console.log(output + ': ' + publicData.count + ' published counts in ' + groups.length
  + ' monthly cells (minimum ' + threshold + '); NBA synthetic sample only, no raw incident CSVs');
