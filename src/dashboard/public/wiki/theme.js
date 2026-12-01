var STORAGE_KEY = 'theme';

var lightVars = {
  '--bg-base': 'var(--color-theme-bg)',
  '--bg-surface': 'var(--color-white)',
  '--bg-raised': 'var(--color-theme-raised)',
  '--bg-overlay': 'var(--color-theme-alt)',
  '--border': 'rgba(var(--rgb-black), 0.1)',
  '--border-light': 'rgba(var(--rgb-black), 0.15)',
  '--border-focus': 'var(--color-indigo-500)',
  '--text-primary': 'var(--color-ink-700)',
  '--text-secondary': 'var(--color-theme-text-secondary)',
  '--text-muted': 'var(--color-theme-text-muted)',
  '--accent': 'var(--color-indigo-500)',
  '--accent-hover': 'var(--color-indigo-600)',
  '--accent-glow': 'rgba(var(--rgb-indigo-500), 0.1)',
  '--green': 'var(--color-green-500)',
  '--green-bg': 'rgba(var(--rgb-green-500), 0.1)',
  '--yellow': 'var(--color-gold-500)',
  '--yellow-bg': 'rgba(var(--rgb-gold-500), 0.1)',
  '--red': 'var(--color-red-500)',
  '--red-bg': 'rgba(var(--rgb-red-500), 0.1)',
  '--purple': 'var(--color-violet-500)',
  '--purple-bg': 'rgba(var(--rgb-violet-500), 0.1)',
  '--cyan': 'var(--color-cyan-500)',
  '--cyan-bg': 'rgba(var(--rgb-cyan-500), 0.1)',
  '--shadow-sm': '0 1px 2px 0 rgba(var(--rgb-black), 0.06)',
  '--shadow': '0 4px 6px -1px rgba(var(--rgb-black), 0.08), 0 2px 4px -2px rgba(var(--rgb-black), 0.06)',
  '--shadow-lg': '0 10px 15px -3px rgba(var(--rgb-black), 0.08), 0 4px 6px -4px rgba(var(--rgb-black), 0.06)',
  '--shadow-glow': '0 0 20px var(--accent-glow)',
  '--wiki-sticky-bg': 'var(--color-white)',
  '--wiki-th-bg': 'var(--color-theme-raised)',
  '--wiki-th-border': 'rgba(var(--rgb-black), 0.08)',
  '--wiki-row-hover': 'rgba(var(--rgb-indigo-500), 0.05)',
  '--wiki-row-alt': 'rgba(var(--rgb-black), 0.02)'
};

var darkVars = {
  '--bg-base': 'var(--color-neutral-950)',
  '--bg-surface': 'var(--color-theme-surface)',
  '--bg-raised': 'var(--color-neutral-900)',
  '--bg-overlay': 'var(--color-neutral-800)',
  '--border': 'rgba(var(--rgb-white), 0.08)',
  '--border-light': 'rgba(var(--rgb-white), 0.12)',
  '--border-focus': 'var(--color-indigo-500)',
  '--text-primary': 'var(--color-slate-50)',
  '--text-secondary': 'var(--color-slate-400)',
  '--text-muted': 'var(--color-slate-500)',
  '--accent': 'var(--color-indigo-500)',
  '--accent-hover': 'var(--color-indigo-600)',
  '--accent-glow': 'rgba(var(--rgb-indigo-500), 0.15)',
  '--green': 'var(--color-green-500)',
  '--green-bg': 'rgba(var(--rgb-green-500), 0.1)',
  '--yellow': 'var(--color-gold-500)',
  '--yellow-bg': 'rgba(var(--rgb-gold-500), 0.1)',
  '--red': 'var(--color-red-500)',
  '--red-bg': 'rgba(var(--rgb-red-500), 0.1)',
  '--purple': 'var(--color-violet-500)',
  '--purple-bg': 'rgba(var(--rgb-violet-500), 0.1)',
  '--cyan': 'var(--color-cyan-500)',
  '--cyan-bg': 'rgba(var(--rgb-cyan-500), 0.1)',
  '--shadow-sm': '0 1px 2px 0 rgba(var(--rgb-black), 0.5)',
  '--shadow': '0 4px 6px -1px rgba(var(--rgb-black), 0.5), 0 2px 4px -2px rgba(var(--rgb-black), 0.5)',
  '--shadow-lg': '0 10px 15px -3px rgba(var(--rgb-black), 0.5), 0 4px 6px -4px rgba(var(--rgb-black), 0.5)',
  '--shadow-glow': '0 0 20px var(--accent-glow)',
  '--wiki-sticky-bg': 'var(--color-ink-850)',
  '--wiki-th-bg': 'var(--color-ink-830)',
  '--wiki-th-border': 'rgba(var(--rgb-white), 0.07)',
  '--wiki-row-hover': 'rgba(var(--rgb-indigo-500), 0.07)',
  '--wiki-row-alt': 'rgba(var(--rgb-white), 0.016)'
};

var styleEl = null;

function ensureStyleEl() {
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'wiki-theme-overrides';
    document.head.appendChild(styleEl);
  }
}

function applyVars(vars) {
  ensureStyleEl();
  var css = '';
  Object.keys(vars).forEach(function(key) {
    css += key + ':' + vars[key] + ';';
  });
  styleEl.textContent = ':root{' + css + '}';
}

function clearOverrides() {
  ensureStyleEl();
  styleEl.textContent = '';
}

function applyTheme(name) {
  document.body.classList.remove('wiki-theme-dark', 'wiki-theme-light');
  if (name === 'light') {
    document.body.classList.add('wiki-theme-light');
    applyVars(lightVars);
  } else {
    document.body.classList.add('wiki-theme-dark');
    clearOverrides();
  }
}

export function getTheme() {
  try {
    var stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('wiki-theme');
    if (stored === 'light' || stored === 'dark') return stored;
    var docTheme = document.documentElement.getAttribute('data-theme');
    if (docTheme === 'light' || docTheme === 'dark') return docTheme;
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
