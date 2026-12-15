// Local-only preview transport. No source CSV is fetched, copied or inferred.
(() => {
  'use strict';
  const files = new Map([
    ['臺北市自行車竊盜點位資訊-UTF8.csv', '自行車竊盜'],
    ['臺北市住宅竊盜點位資訊-UTF8.csv', '住宅竊盜'],
    ['臺北市汽車竊盜點位資訊-UTF8.csv', '汽車竊盜'],
    ['臺北市機車竊盜點位資訊-UTF8.csv', '機車竊盜'],
    ['臺北市街頭隨機強盜案件點位資訊.csv', '強盜'],
    ['臺北市街頭隨機搶奪案件點位資訊.csv', '搶奪'],
  ]);
  const categories = [...files.values()];
  const districts = ['中山區', '中正區', '信義區', '內湖區', '北投區', '南港區',
    '士林區', '大同區', '大安區', '文山區', '松山區', '萬華區'];
  const sample = new Map(categories.map(type => [type, []]));
  const pad = n => String(n).padStart(2, '0');

  for (let year = 104; year <= 111; year++) {
    for (const [d, district] of districts.entries()) {
      // The browser regression can simulate a year in which one district has
      // no reports. Normal preview fixtures always cover all districts.
      if (window.originalFixtureWithoutBeitou107 && district === '北投區' && year === 107) continue;
      for (const [c, type] of categories.entries()) {
        const n = c < 4 ? 1 + ((year - 101) * 3 + d * (7 + c) + c * 5) % (4 + c)
          : Number(d === (year * 3 + c) % districts.length);
        for (let i = 0; i < n; i++) {
          const month = 1 + (year + d * 2 + c + i) % 12;
          const hour = 2 * ((d * (c + 2) + i + year + 3 * c) % 12);
          sample.get(type).push({
            案類: type,
            發生日期: String(year) + pad(month) + '01',
            發生時段: pad(hour) + '~' + pad(hour + 2),
            發生地點: district + '合成示例',
          });
        }
      }
    }
  }

  // The untouched project still calls its authored d3.csv entry point. This
  // preview transport never falls through to a network request.
  d3.csv = path => {
    const type = files.get(path);
    if (!type) return Promise.reject(Error('The original preview has no source CSV access.'));
    return Promise.resolve(sample.get(type).map(row => ({...row})));
  };
  document.documentElement.dataset.originalFixture = 'ready';
})();
