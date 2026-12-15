// Assemble the byte-exact historical renderer with a synthetic-only transport.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildMaintainedTaipei} from './course-runtime/taipei-final/build.mjs';

const archive = 'course-originals/taipei-final';
const read = path => readFileSync(path);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const htmlHash = '0cb5d2347c3180869a157fefeca478112e56e99e87db2934cf9192667151bf43';
const jsHash = 'b23efa2bac52c0de8a6cb2f97ec216ec21be30c1cf2979b4b6c931be7ffbadd1';
const boundaryHash = 'ed9df58cc441269c9260094d7afe13083d06d26ca71bc7dbd5b3810df7ed0b47';

export function safeOriginalBoundaries() {
  const {features} = JSON.parse(read('Taipei.json'));
  const boundary = {
    type: 'FeatureCollection',
    features: features.map(({properties, geometry}) => {
      assert.equal(geometry.type, 'Polygon');
      assert.ok(typeof properties.TNAME === 'string');
      const coordinates = geometry.coordinates.map(ring => ring.map(([lon, lat]) => {
        assert.ok(Number.isFinite(lon) && Number.isFinite(lat));
        return [lon, lat];
      }));
      return {type: 'Feature', properties: {TNAME: properties.TNAME}, geometry: {type: 'Polygon', coordinates}};
    }),
  };
  assert.equal(boundary.features.length, 12);
  const bytes = JSON.stringify(boundary);
  assert.equal(sha256(bytes), boundaryHash, 'Restore only the already-published district boundaries');
  return bytes;
}

function originalPage(bytes, navigation) {
  const fence = '<script src="https://d3js.org/d3.v5.min.js"></script>';
  const script = '<script src="main.js"></script>';
  const original = bytes.toString('utf8');
  assert.equal(original.split(fence).length, 2);
  assert.equal(original.split(script).length, 2);
  const course = '<header class="legacy-course"><p>合成示例 · 所有件數都不是臺北市實際案件。</p>' +
    (navigation ? '<nav aria-label="資料視覺化作品集"><a href="./" aria-current="page">原版期末專題</a>' +
      '<a href="./monthly/">真實公開月報</a><a href="./labs/nba-explorer/">NBA 球員探索</a></nav><small class="legacy-scroll">原版圖表可左右滑動。</small>' : '') +
    '<p id="original-error" role="alert" hidden>無法載入合成示例。沒有讀取原始案件檔。</p></header>';
  return original
    .replace('<html>', '<html lang="zh-Hant">')
    .replace('<head>', '<head>\n\t<meta name="viewport" content="width=device-width, initial-scale=1">\n\t' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; connect-src \'self\'; object-src \'none\'; form-action \'none\'; base-uri \'none\'">\n\t' +
      '<link rel="stylesheet" href="./original-course.css">')
    .replace('<body>', '<body>\n\t' + course)
    .replace('</select>\r\n\t</div>\r\n\t\r\n\t<svg', '</select><span class="legacy-note">（只影響地區×時段圖）</span>\r\n\t</div>\r\n\t\r\n\t<svg')
    .replace(fence, '<script src="vendor/d3.v5.16.0.min.js" integrity="sha256-Xb6SSzhH3wEPC4Vy3W70Lqh9Y3Du/3KxPqI2JHQSpTw="></script>\n\t<script src="fixture-transport.js"></script>')
    .replace(script, '<script src="original-entry.js"></script>');
}

export function writeOriginal(output, {navigation = false, maintained = false} = {}) {
  const html = read(join(archive, 'index.html'));
  const js = read(join(archive, 'main.js'));
  assert.equal(sha256(html), htmlHash);
  assert.equal(sha256(js), jsHash);
  const page = originalPage(html, navigation);
  const boundary = safeOriginalBoundaries();
  mkdirSync(output);
  mkdirSync(join(output, 'vendor'));
  writeFileSync(join(output, 'index.html'), page);
  const runtime = maintained ? buildMaintainedTaipei(js.toString('utf8'),
    read('course-runtime/taipei-final/data-state.js').toString('utf8')) : js;
  writeFileSync(join(output, 'main.js'), runtime);
  writeFileSync(join(output, 'Taipei.json'), boundary);
  for (const [source, dest] of [['fixture-transport.js', 'fixture-transport.js'],
    ['entry.js', 'original-entry.js'], ['courses.css', 'original-course.css']]) {
    copyFileSync(join(archive, source), join(output, dest));
  }
  for (const vendor of ['d3.v5.16.0.min.js', 'd3-v5.16.0.LICENSE.txt']) {
    copyFileSync(join('vendor', vendor), join(output, 'vendor', vendor));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2] || '_original-preview';
  writeOriginal(output);
  console.log(output + ': original renderer, public district boundaries and synthetic fixture only');
}
