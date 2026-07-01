import { registry } from '../blocks/registry.js';

var commands = [];

export function initSlashCommands() {
  commands = [];
  var cats = registry.categorized();
  Object.keys(cats).forEach(function(cat) {
    cats[cat].forEach(function(block) {
      commands.push({
        type: block.type,
        label: block.label,
        icon: block.icon,
        category: cat,
        keywords: [block.label.toLowerCase(), block.type.replace(/_/g, ' '), cat.toLowerCase()]
      });
    });
  });
}

export function searchCommands(query) {
  if (!commands.length) initSlashCommands();
  var q = query.toLowerCase().trim();
  if (!q) return commands.slice(0, 12);
  return commands.filter(function(cmd) {
    return cmd.keywords.some(function(kw) { return kw.indexOf(q) >= 0; });
  }).slice(0, 12);
}

export function showSlashMenu(container, onSelect) {
  hideSlashMenu();
  var menu = document.createElement('div');
  menu.className = 'wiki-slash-menu';
  menu.id = 'wiki-slash-menu';
  menu.innerHTML = '<div class="wiki-slash-menu-header">Insert block</div><div class="wiki-slash-menu-list" id="wiki-slash-menu-list"></div>';
  container.parentNode.insertBefore(menu, container.nextSibling);

  var list = menu.querySelector('#wiki-slash-menu-list');
  renderSlashResults(list, '', onSelect);

  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'wiki-slash-menu-search';
  input.placeholder = 'Search blocks...';
  input.id = 'wiki-slash-search';
  menu.insertBefore(input, list);

  input.addEventListener('input', function() {
    renderSlashResults(list, input.value, onSelect);
  });

  input.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') { hideSlashMenu(); return; }
    var items = list.querySelectorAll('.wiki-slash-item');
    var active = list.querySelector('.wiki-slash-item.active');
    var idx = Array.from(items).indexOf(active);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (active) active.classList.remove('active');
      idx = (idx + 1) % items.length;
      items[idx]?.classList.add('active');
      items[idx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (active) active.classList.remove('active');
      idx = idx <= 0 ? items.length - 1 : idx - 1;
      items[idx]?.classList.add('active');
      items[idx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active) active.click();
    }
  });

  setTimeout(function() { input.focus(); }, 50);
}

function renderSlashResults(list, query, onSelect) {
  var results = searchCommands(query);
  if (!results.length) {
    list.innerHTML = '<div class="wiki-slash-empty">No blocks found</div>';
    return;
  }
  var cats = {};
  results.forEach(function(cmd) {
    if (!cats[cmd.category]) cats[cmd.category] = [];
    cats[cmd.category].push(cmd);
  });
  var html = '';
  Object.keys(cats).forEach(function(cat) {
    html += '<div class="wiki-slash-category">' + cat + '</div>';
    cats[cat].forEach(function(cmd) {
      html += '<div class="wiki-slash-item" data-type="' + cmd.type + '"><span class="wiki-slash-icon">' + getIconSvg(cmd.icon) + '</span><span class="wiki-slash-label">' + cmd.label + '</span><span class="wiki-slash-type">' + cmd.type + '</span></div>';
    });
  });
  list.innerHTML = html;
  list.querySelectorAll('.wiki-slash-item').forEach(function(item) {
    item.addEventListener('click', function() {
      onSelect(item.dataset.type);
      hideSlashMenu();
    });
  });
  var first = list.querySelector('.wiki-slash-item');
  if (first) first.classList.add('active');
}

export function hideSlashMenu() {
  var menu = document.getElementById('wiki-slash-menu');
  if (menu) menu.remove();
}

function getIconSvg(icon) {
  var icons = {
    heading: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 12h8M4 18V6M12 18V6"/></svg>',
    type: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>',
    image: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
    table: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
    code: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    columns: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>',
    quote: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V21z"/></svg>',
    minus: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    list: '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  };
  return icons[icon] || icons['type'];
}
