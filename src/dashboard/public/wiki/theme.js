var STORAGE_KEY = 'theme';

var lightVars = {
  '--bg-base': '#f8f9fa',
  '--bg-surface': '#ffffff',
  '--bg-raised': '#f1f3f5',
  '--bg-overlay': '#e9ecef',
  '--border': 'rgba(0, 0, 0, 0.1)',
  '--border-light': 'rgba(0, 0, 0, 0.15)',
  '--border-focus': '#6366f1',
  '--text-primary': '#1a1a2e',
  '--text-secondary': '#495057',
  '--text-muted': '#868e96',
  '--accent': '#6366f1',
  '--accent-hover': '#4f46e5',
  '--accent-glow': 'rgba(99, 102, 241, 0.1)',
  '--green': '#10b981',
  '--green-bg': 'rgba(16, 185, 129, 0.1)',
  '--yellow': '#f59e0b',
  '--yellow-bg': 'rgba(245, 158, 11, 0.1)',
  '--red': '#ef4444',
  '--red-bg': 'rgba(239, 68, 68, 0.1)',
  '--purple': '#8b5cf6',
  '--purple-bg': 'rgba(139, 92, 246, 0.1)',
  '--cyan': '#06b6d4',
  '--cyan-bg': 'rgba(6, 182, 212, 0.1)',
  '--shadow-sm': '0 1px 2px 0 rgba(0, 0, 0, 0.06)',
  '--shadow': '0 4px 6px -1px rgba(0, 0, 0, 0.08), 0 2px 4px -2px rgba(0, 0, 0, 0.06)',
  '--shadow-lg': '0 10px 15px -3px rgba(0, 0, 0, 0.08), 0 4px 6px -4px rgba(0, 0, 0, 0.06)',
  '--shadow-glow': '0 0 20px var(--accent-glow)',
  '--wiki-sticky-bg': '#ffffff',
  '--wiki-th-bg': '#f1f3f5',
  '--wiki-th-border': 'rgba(0, 0, 0, 0.08)',
  '--wiki-row-hover': 'rgba(99, 102, 241, 0.05)',
  '--wiki-row-alt': 'rgba(0, 0, 0, 0.02)'
};

var darkVars = {
  '--bg-base': '#0a0a0a',
  '--bg-surface': '#111111',
  '--bg-raised': '#1a1a1a',
  '--bg-overlay': '#222222',
  '--border': 'rgba(255, 255, 255, 0.08)',
  '--border-light': 'rgba(255, 255, 255, 0.12)',
  '--border-focus': '#6366f1',
  '--text-primary': '#f8fafc',
  '--text-secondary': '#94a3b8',
  '--text-muted': '#64748b',
  '--accent': '#6366f1',
  '--accent-hover': '#4f46e5',
  '--accent-glow': 'rgba(99, 102, 241, 0.15)',
  '--green': '#10b981',
  '--green-bg': 'rgba(16, 185, 129, 0.1)',
  '--yellow': '#f59e0b',
  '--yellow-bg': 'rgba(245, 158, 11, 0.1)',
  '--red': '#ef4444',
  '--red-bg': 'rgba(239, 68, 68, 0.1)',
  '--purple': '#8b5cf6',
  '--purple-bg': 'rgba(139, 92, 246, 0.1)',
  '--cyan': '#06b6d4',
  '--cyan-bg': 'rgba(6, 182, 212, 0.1)',
  '--shadow-sm': '0 1px 2px 0 rgba(0, 0, 0, 0.5)',
  '--shadow': '0 4px 6px -1px rgba(0, 0, 0, 0.5), 0 2px 4px -2px rgba(0, 0, 0, 0.5)',
  '--shadow-lg': '0 10px 15px -3px rgba(0, 0, 0, 0.5), 0 4px 6px -4px rgba(0, 0, 0, 0.5)',
  '--shadow-glow': '0 0 20px var(--accent-glow)',
  '--wiki-sticky-bg': '#0f0f14',
  '--wiki-th-bg': '#13131d',
  '--wiki-th-border': 'rgba(255,255,255,0.07)',
  '--wiki-row-hover': 'rgba(99,102,241,0.07)',
  '--wiki-row-alt': 'rgba(255,255,255,0.016)'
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
