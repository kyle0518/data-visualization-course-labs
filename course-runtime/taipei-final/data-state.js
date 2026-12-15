// Narrow fixes to the original Taipei demo's input aggregation and selector state.
// Chart construction, transitions, colors, view coordinates and hover behavior
// are still sourced from the byte-exact archived renderer.
const originalDistricts = ['中山區', '中正區', '信義區', '內湖區', '北投區', '南港區',
  '士林區', '大同區', '大安區', '文山區', '松山區', '萬華區'];
const originalPeriods = Array.from({length: 12}, (_, i) => (2 * i) + '~' + (2 * i + 2));
const originalZeros = labels => Object.fromEntries(labels.map(label => [label, 0]));

function originalRocYear(value) {
  const parts = /^(\d{3})(\d{2})(\d{2})$/.exec(String(value ?? '').trim());
  if (!parts) return null;
  const [, yy, mm, dd] = parts;
  if (Number(yy) === 0) return null;
  const year = Number(yy) + 1911, month = Number(mm), day = Number(dd);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? Number(yy) : null;
}

function originalHourBucket(value) {
  const parts = /^(\d{1,2})\s*[~～]\s*(\d{1,2})$/.exec(String(value ?? '').trim());
  if (!parts) return null;
  const start = Number(parts[1]), end = Number(parts[2]);
  if (start > 23 || end > 24) return null;
  const midpoint = ((start + end + (end < start ? 24 : 0)) / 2) % 24;
  return originalPeriods[Math.floor(midpoint / 2)];
}

function processData(data, opt = 'All') {
  const types = cases.slice(1);
  caseCount = originalZeros(types);
  districtCount = originalZeros(originalDistricts);
  periodCount = originalZeros(originalPeriods);
  dpData = Object.fromEntries(originalDistricts.map(district => [district, originalZeros(originalPeriods)]));
  dcData = Object.fromEntries(originalDistricts.map(district => [district, originalZeros(types)]));
  cpData = Object.fromEntries(types.map(type => [type, originalZeros(originalPeriods)]));
  dpcData = Object.fromEntries(originalDistricts.map(district => [district,
    Object.fromEntries(originalPeriods.map(period => [period, originalZeros(types)]))]));
  let invalidRows = 0, unclassifiedTimes = 0;

  for (const row of data) {
    const year = originalRocYear(row?.發生日期);
    const district = String(row?.發生地點 ?? '').match(districtRegex)?.[0];
    const type = row?.案類;
    if (year === null || !Object.hasOwn(districtCount, district) || !Object.hasOwn(caseCount, type)) {
      invalidRows++;
      continue;
    }
    if (opt !== 'All' && Number(opt) !== year) continue;
    districtCount[district]++;
    caseCount[type]++;
    dcData[district][type]++;
    const period = originalHourBucket(row.發生時段);
    if (period === null) {
      // Do not invent a period; keep the valid date/district/category counts.
      unclassifiedTimes++;
      continue;
    }
    periodCount[period]++;
    dpData[district][period]++;
    cpData[type][period]++;
    dpcData[district][period][type]++;
  }

  districtMax = Math.max(...Object.values(districtCount));
  cpMax = Math.max(...Object.values(cpData).flatMap(Object.values));
  dpMax = Math.max(...Object.values(dpData).flatMap(Object.values));
  return {invalidRows, unclassifiedTimes};
}

function updateOriginalDistrictHeatmap() {
  const type = d3.select('#selectCaseButton').property('value');
  const narrowed = type && type !== 'All';
  const color = d3.scaleSequential(d3.interpolateYlOrRd).domain([0, Math.max(1, narrowed ? dpcMax[type] : dpMax)]);
  function value() {
    const cell = d3.select(this), district = cell.attr('xLabel'), period = cell.attr('yLabel');
    return narrowed ? dpcData[district][period][type] : dpData[district][period];
  }
  heatmapDP.select('#graph').selectAll('rect')
    .transition().duration(2000)
    .attr('value', value)
    .style('fill', function () { return color(value.call(this)); });
}
