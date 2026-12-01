const VENDOR = {
  marked: {
    url: 'https://cdn.jsdelivr.net/npm/marked@9.1.6/marked.min.js',
    integrity: 'sha384-odPBjvtXVM/5hOYIr3A1dB+flh0c3wAT3bSesIOqEGmyUA4JoKf/YTWy0XKOYAY7',
  },
  diff: {
    url: 'https://cdn.jsdelivr.net/npm/diff@5.2.0/dist/diff.min.js',
    integrity: 'sha384-lJJVaUgxmk/PVfQnAsGN1QuJZrE+n6bg2EMu33yVZOJ2av/3UzTHbmnPCI7ENJYa',
  },
};

const ACE_URL = '/vendor/ace/ace.js';


const pending = new Map();

function injectScript(src, integrity) {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = 'anonymous';
    }
    script.onload = () => resolve(true);
    script.onerror = () => {
      console.warn('[wiki-vendor] failed to load', src);
      resolve(false);
    };
    document.head.appendChild(script);
  });
}

function load(key, src, integrity) {
  if (!pending.has(key)) pending.set(key, injectScript(src, integrity));
  return pending.get(key);
}

export function loadMarked() {
  return window.marked ? Promise.resolve(true) : load('marked', VENDOR.marked.url, VENDOR.marked.integrity);
}

export function loadDiff() {
  return window.Diff ? Promise.resolve(true) : load('diff', VENDOR.diff.url, VENDOR.diff.integrity);
}


export function loadWikiVendor() {
  return Promise.all([loadMarked(), loadDiff()]).then((results) => results.every(Boolean));
}


export function loadAce() {
  return window.ace ? Promise.resolve(true) : load('ace', ACE_URL);
}
