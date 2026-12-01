(function applyThemeBeforePaint() {
  var saved = localStorage.getItem('theme') || localStorage.getItem('wiki-theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
})();




document.addEventListener('DOMContentLoaded', function () {
  function enable(link) {
    if (link.dataset.mediaOnload) link.media = link.dataset.mediaOnload;
  }
  document.querySelectorAll('link[data-media-onload]').forEach(function (link) {
    if (link.sheet) {
      enable(link);
    } else {
      link.addEventListener('load', function () { enable(link); });
    }
  });
});
