import { showPromptDialog } from '../context.js';

var activeToolbar = null;

const ICONS = {
  bold: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 12a4 4 0 0 0 0-8H6v8"/><path d="M15 20a4 4 0 0 0 0-8H6v8Z"/></svg>',
  italic: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/></svg>',
  underline: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v7a6 6 0 0 0 6 6 6 6 0 0 0 6-6V3"/><line x1="4" y1="21" x2="20" y2="21"/></svg>',
  link: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  code: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
  list: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  clear: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>'
};

async function insertLink() {
  var url = await showPromptDialog('Enter URL:', 'https://');
  if (url) {
    document.execCommand('createLink', false, url);
  }
}

function wrapCode() {
  var sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  var range = sel.getRangeAt(0);
  var selected = range.toString();
  if (!selected) return;

  var code = document.createElement('code');
  code.textContent = selected;
  range.deleteContents();
  range.insertNode(code);

  sel.removeAllRanges();
  var newRange = document.createRange();
  newRange.selectNodeContents(code);
  sel.addRange(newRange);
}

function resolveColor(value) {
  if (!value || value.indexOf('var(') !== 0) return value;
  var name = value.slice(4, -1).trim();
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || value;
}

function applyColor(color) {
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('foreColor', false, resolveColor(color));
}

function toolbarButton(cmd, label, title, icon, extraStyle) {
  return '<button type="button" data-cmd="' + cmd + '" title="' + title + '" aria-label="' + label + '" style="width:auto;padding:0 7px;gap:4px;' + (extraStyle || '') + '">' +
    icon + '<span class="wiki-fmt-label" style="font-size:11px;line-height:1;white-space:nowrap;">' + label + '</span></button>';
}

function createToolbarHTML() {
  return '<div class="wiki-formatting-toolbar" role="toolbar" aria-label="Text formatting">' +
    toolbarButton('bold', 'Bold', 'Bold (Ctrl+B)', ICONS.bold) +
    toolbarButton('italic', 'Italic', 'Italic (Ctrl+I)', ICONS.italic) +
    toolbarButton('underline', 'Underline', 'Underline (Ctrl+U)', ICONS.underline) +
    toolbarButton('link', 'Link', 'Link', ICONS.link) +
    '<div class="wiki-toolbar-divider"></div>' +
    toolbarButton('list', 'List', 'Bulleted List', ICONS.list) +
    toolbarButton('code', 'Code', 'Inline Code', ICONS.code) +
    '<div class="wiki-toolbar-divider"></div>' +
    '<div class="wiki-color-picker-wrap">' +
      '<button type="button" class="wiki-color-btn" title="Text Color" aria-label="Text Color" style="color: var(--text-primary);width:auto;padding:0 7px;gap:4px;"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2v20"/><path d="M2 12h20"/></svg><span class="wiki-fmt-label" style="font-size:11px;line-height:1;white-space:nowrap;">Color</span></button>' +
      '<div class="wiki-color-picker-menu">' +
        '<button type="button" data-cmd="color" data-val="var(--color-red-400)" style="background:var(--color-red-400)" title="Red" aria-label="Red"></button>' +
        '<button type="button" data-cmd="color" data-val="var(--color-blue-400)" style="background:var(--color-blue-400)" title="Blue" aria-label="Blue"></button>' +
        '<button type="button" data-cmd="color" data-val="var(--color-green-300)" style="background:var(--color-green-300)" title="Green" aria-label="Green"></button>' +
        '<button type="button" data-cmd="color" data-val="var(--color-gold-400)" style="background:var(--color-gold-400)" title="Gold" aria-label="Gold"></button>' +
        '<button type="button" data-cmd="color" data-val="var(--color-violet-300)" style="background:var(--color-violet-300)" title="Purple" aria-label="Purple"></button>' +
        '<button type="button" data-cmd="color" data-val="inherit" style="background:var(--color-neutral-650)" title="Default" aria-label="Default color"></button>' +
      '</div>' +
    '</div>' +
    '<div class="wiki-toolbar-divider"></div>' +
    toolbarButton('clear', 'Clear', 'Clear Formatting', ICONS.clear) +
    '</div>';
}

export function showFormattingToolbar(element) {
  hideFormattingToolbar();

  if (!element) return;

  var toolbar = document.createElement('div');
  toolbar.className = 'wiki-formatting-toolbar-wrap';
  toolbar.innerHTML = createToolbarHTML();

  var rect = element.getBoundingClientRect();
  toolbar.style.position = 'absolute';



  var sel = window.getSelection();
  if (sel.rangeCount > 0) {
    var rangeRect = sel.getRangeAt(0).getBoundingClientRect();
    if (rangeRect.width > 0) {
      rect = rangeRect;
    }
  }

  document.body.appendChild(toolbar);


  var tbRect = toolbar.getBoundingClientRect();
  var left = rect.left + (rect.width / 2) - (tbRect.width / 2);

  left = Math.max(10, Math.min(left, window.innerWidth - tbRect.width - 10));

  toolbar.style.left = left + 'px';
  toolbar.style.top = (rect.top - tbRect.height - 10 + window.scrollY) + 'px';
  toolbar.style.zIndex = '9999';

  activeToolbar = toolbar;

  toolbar.addEventListener('mousedown', function(e) {
    e.preventDefault();
  });

  toolbar.addEventListener('click', async function(e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    e.preventDefault();

    var cmd = btn.dataset.cmd;
    var val = btn.dataset.val;

    switch (cmd) {
      case 'bold': document.execCommand('bold'); break;
      case 'italic': document.execCommand('italic'); break;
      case 'underline': document.execCommand('underline'); break;
      case 'list': document.execCommand('insertUnorderedList'); break;
      case 'clear': document.execCommand('removeFormat'); break;
      case 'color': applyColor(val); break;
      case 'link': await insertLink(); break;
      case 'code': wrapCode(); break;
    }
  });
}

export function hideFormattingToolbar() {
  if (activeToolbar) {
    activeToolbar.remove();
    activeToolbar = null;
  }
}
