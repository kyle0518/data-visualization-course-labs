// Single navigation source for all three published Pages routes.
const tabs = [
  ['original', '', '原版期末專題'],
  ['monthly', 'monthly/', '真實公開月報'],
  ['nba', 'labs/nba-explorer/', 'NBA 球員探索'],
];
const roots = {original: './', monthly: '../', nba: '../../'};

export function courseMasthead(active) {
  const root = roots[active];
  if (!root) throw new Error('Unknown course page ' + active);
  const links = tabs.map(([page, path, label], index) =>
    '<a href="' + (active === page ? './' : root + path) + '"' +
    (active === page ? ' aria-current="page"' : '') +
    '><span aria-hidden="true">' + String(index + 1).padStart(2, '0') +
    '</span>' + label + '</a>').join('');
  return '<header class="dv-masthead"><div class="dv-shell dv-bar">' +
    '<a class="dv-brand" href="' + root + '"><span class="dv-mark" aria-hidden="true"></span>' +
    '<span><strong>資料視覺化作品集</strong><small>DATA VISUALIZATION LABS</small></span></a>' +
    '<nav class="dv-tabs" aria-label="資料視覺化作品集">' + links + '</nav></div></header>';
}

export function replaceCourseMasthead(html, active) {
  const start = '<!-- course-navigation:start -->', end = '<!-- course-navigation:end -->';
  const first = html.indexOf(start), last = html.indexOf(end);
  if (first < 0 || last <= first || first !== html.lastIndexOf(start) || last !== html.lastIndexOf(end)) {
    throw new Error('Could not unambiguously find navigation for ' + active);
  }
  return html.slice(0, first) + courseMasthead(active) + html.slice(last + end.length);
}
