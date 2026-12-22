var STORAGE_KEY = 'theme';

function removeLegacyOverrides() {
  var existing = document.getElementById('wiki-theme-overrides');
  if (existing) existing.remove();
}

function applyTheme(name) {
  removeLegacyOverrides();
  document.body.classList.remove('wiki-theme-dark', 'wiki-theme-light');
  document.body.classList.add(name === 'light' ? 'wiki-theme-light' : 'wiki-theme-dark');
}

export function getTheme() {
  try {
    var docTheme = document.documentElement.getAttribute('data-theme');
    if (docTheme === 'light' || docTheme === 'dark') return docTheme;
    var stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('wiki-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {}
  return 'dark';
}

export function setTheme(name) {
  if (name !== 'light' && name !== 'dark') name = 'dark';
  try {
    localStorage.setItem(STORAGE_KEY, name);
    localStorage.setItem('wiki-theme', name);
    document.documentElement.setAttribute('data-theme', name);
  } catch {}
  applyTheme(name);
}

export function toggleTheme() {
  var current = getTheme();
  var next = current === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}

applyTheme(getTheme());

if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
  var observer = new MutationObserver(function() {
    applyTheme(getTheme());
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
