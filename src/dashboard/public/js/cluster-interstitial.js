(function () {
  'use strict';
  var target = document.body.getAttribute('data-cluster-target');
  if (!target) return;
  var secs = 5;
  var count = document.getElementById('count');
  function go() { window.location.href = target; }
  var goBtn = document.getElementById('go');
  var stayBtn = document.getElementById('stay');
  if (goBtn) goBtn.addEventListener('click', go);
  if (stayBtn) {
    stayBtn.addEventListener('click', function () {
      window.location.href = window.location.pathname + window.location.search + (window.location.search ? '&' : '?') + 'skip_cluster=1';
    });
  }
  setInterval(function () {
    secs -= 1;
    if (count) count.textContent = secs;
    if (secs <= 0) go();
  }, 1000);
})();
