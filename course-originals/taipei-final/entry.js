// Fail closed: if the synthetic transport isn't present, do not start the
// historical renderer, whose archived default input would be six CSV URLs.
(() => {
  'use strict';
  const warning = document.getElementById('original-error');
  if (window.d3?.version !== '5.16.0' ||
      document.documentElement.dataset.originalFixture !== 'ready') {
    warning.hidden = false;
    return;
  }
  const main = document.createElement('script');
  main.src = './main.js';
  main.addEventListener('error', () => { warning.hidden = false; });
  document.body.append(main);
})();
