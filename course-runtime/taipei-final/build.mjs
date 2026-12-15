import assert from 'node:assert/strict';

// The archive itself is hash-checked by the calling build and never rewritten.
// These guarded edits remove two conflicting selector paths and the unsafe
// historical data aggregation, not any of the D3 view construction.
export function buildMaintainedTaipei(archive, helpers) {
  let js = archive.replace(/\r\n/g, '\n');
  function replaceSection(first, last, replacement) {
    const from = js.indexOf(first);
    const to = js.indexOf(last, from + first.length);
    assert.ok(from >= 0 && to > from && from === js.lastIndexOf(first),
      'Missing or ambiguous archived Taipei section: ' + first);
    js = js.slice(0, from) + replacement + js.slice(to);
  }
  function replaceExact(original, replacement, count = 1) {
    const parts = js.split(original);
    assert.equal(parts.length, count + 1, 'Unexpected archived Taipei statement: ' + original);
    js = parts.join(replacement);
  }
  const yearStart = '        let colorScale = d3.scaleSequential(d3.interpolateYlOrRd)\n' +
    '        .domain([0, dpMax]);';
  const casePeriods = '        colorScale = d3.scaleSequential(d3.interpolateYlOrRd)\n' +
    '        .domain([0, cpMax]);';
  replaceSection(yearStart, casePeriods, '        updateOriginalDistrictHeatmap();\n\n');
  replaceExact(casePeriods, casePeriods.replace('        colorScale', '        let colorScale'));
  const selectStart = '    d3.select("#selectCaseButton")\n    .on("change", function(d) {';
  replaceSection(selectStart, '\n\n});', '    d3.select("#selectCaseButton").on("change", updateOriginalDistrictHeatmap);');
  // Degenerate [0, 0] axes place zero at mid-height in D3. Use a nonzero
  // upper bound only for empty data; positive-data domains stay identical.
  for (const [maximum, count] of [
    ['d3.max(barchartData, d => d.value)', 2],
    ['d3.max(linechartData, d => d.value)', 2],
    ['d3.max(data, d => d.value)', 2],
    ['districtMax', 2], ['cpMax', 1], ['max', 1],
  ]) {
    replaceExact('.domain([0, ' + maximum + '])', '.domain([0, Math.max(1, ' + maximum + ')])', count);
  }
  const process = 'function processData(data, opt=';
  const offset = js.indexOf(process);
  assert.ok(offset >= 0 && offset === js.lastIndexOf(process) && js.trimEnd().endsWith('}'));
  const pastParser = js.slice(0, offset);
  return '// Maintained derivation of course-originals/taipei-final/main.js.\n' + pastParser + helpers;
}
