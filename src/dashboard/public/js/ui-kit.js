import { toast } from '../core.js';
import { confirmAction } from './overlay.js';

// Shared shell UI helpers (WS1). Other modules import these or use the
// window globals installed below. Reuses the existing overlay/toast code.

export { confirmAction };

export function undoToast(message, onUndo, { timeoutMs = 10000 } = {}) {
  return toast(message, 'info', { label: 'Undo', fn: onUndo }, timeoutMs);
}

function closeExistingMoreMenus() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.ui-more-menu').forEach((menu) => menu.remove());
}

export function moreMenu(anchorEl, items = []) {
  if (typeof document === 'undefined' || !anchorEl) return null;
  const existing = anchorEl._uiMoreMenu;
  if (existing && existing.isConnected) {
    existing.remove();
    anchorEl._uiMoreMenu = null;
    return null;
  }
  closeExistingMoreMenus();

  const menu = document.createElement('div');
  menu.className = 'ui-more-menu';
  menu.setAttribute('role', 'menu');

  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  list.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-more-menu-item' + (item.danger ? ' is-danger' : '');
    btn.setAttribute('role', 'menuitem');
    if (item.disabled) btn.disabled = true;
    btn.textContent = String(item.label ?? '');
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      cleanup();
      if (typeof item.onSelect === 'function') item.onSelect(item, event);
    });
    menu.appendChild(btn);
  });

  if (!menu.childElementCount) return null;

  document.body.appendChild(menu);
  const rect = anchorEl.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  let left = rect.right - menuRect.width;
  if (left < margin) left = margin;
  if (left + menuRect.width > window.innerWidth - margin) left = Math.max(margin, window.innerWidth - margin - menuRect.width);
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - margin) top = Math.max(margin, rect.top - menuRect.height - 6);
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  anchorEl._uiMoreMenu = menu;
  if (anchorEl.setAttribute) anchorEl.setAttribute('aria-expanded', 'true');

  function onOutside(event) {
    if (menu.contains(event.target) || anchorEl.contains(event.target)) return;
    cleanup();
  }
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
      try { anchorEl.focus(); } catch {}
    }
  }
  function cleanup() {
    document.removeEventListener('mousedown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    if (anchorEl._uiMoreMenu === menu) anchorEl._uiMoreMenu = null;
    if (anchorEl.setAttribute) anchorEl.setAttribute('aria-expanded', 'false');
    if (menu.isConnected) menu.remove();
  }
  menu._close = cleanup;
  setTimeout(() => {
    if (!menu.isConnected) return;
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
  try {
    const first = menu.querySelector('button:not(:disabled)');
    if (first) first.focus();
  } catch {}
  return menu;
}

export function renderBreadcrumb(crumbs, { className = 'page-header-crumbs' } = {}) {
  if (typeof document === 'undefined') return null;
  const list = Array.isArray(crumbs) ? crumbs : [];
  if (!list.length) return null;
  const nav = document.createElement('nav');
  nav.className = className;
  nav.setAttribute('aria-label', 'Breadcrumb');
  list.forEach((crumb, index) => {
    if (index > 0) {
      const sep = document.createElement('span');
      sep.className = 'topbar-breadcrumb-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '\u203a';
      nav.appendChild(sep);
    }
    const label = String((crumb && crumb.label) ?? crumb ?? '');
    const last = index === list.length - 1;
    const route = crumb && (crumb.route || crumb.page || crumb.href);
    if (!last && route) {
      const link = document.createElement('a');
      link.className = 'topbar-breadcrumb-link';
      link.href = String(route).startsWith('/') ? String(route) : '/' + String(route);
      link.setAttribute('data-click', 'app.navigate');
      link.setAttribute('data-page', String(route));
      if (crumb.onClick) {
        link.addEventListener('click', (event) => { event.preventDefault(); crumb.onClick(event); });
      }
      link.textContent = label;
      nav.appendChild(link);
    } else {
      const span = document.createElement('span');
      span.className = last ? 'topbar-breadcrumb-current' : 'topbar-breadcrumb-text';
      span.textContent = label;
      nav.appendChild(span);
    }
  });
  return nav;
}

function actionNode(spec, variant) {
  if (!spec) return null;
  if (typeof document !== 'undefined' && typeof Node !== 'undefined' && spec instanceof Node) return spec;
  if (typeof spec === 'string') spec = { label: spec };
  const node = document.createElement('button');
  node.type = 'button';
  const cls = variant === 'primary' ? 'btn btn-primary' : 'btn btn-secondary';
  node.className = cls + (spec.className ? ' ' + spec.className : '');
  if (spec.id) node.id = spec.id;
  if (spec.title) node.title = String(spec.title);
  if (spec.ariaLabel) node.setAttribute('aria-label', String(spec.ariaLabel));
  if (spec.danger) node.classList.add('btn-danger');
  if (spec.icon) {
    const icon = document.createElement('i');
    icon.setAttribute('data-lucide', String(spec.icon));
    icon.setAttribute('aria-hidden', 'true');
    node.appendChild(icon);
  }
  const label = document.createElement('span');
  label.textContent = String(spec.label ?? spec.text ?? '');
  node.appendChild(label);
  if (typeof spec.onClick === 'function') node.addEventListener('click', spec.onClick);
  return node;
}

export function pageHeader({ title = '', crumbs = null, primary = null, secondary = null } = {}) {
  if (typeof document === 'undefined') return null;
  const header = document.createElement('div');
  header.className = 'page-header';

  const left = document.createElement('div');
  left.className = 'page-header-main';
  // The top bar already names the page (and its section), so the header only
  // repeats a title or crumbs that say something else.
  const shellTitle = document.getElementById('topbar-title');
  const shellName = (shellTitle?.querySelector('.topbar-breadcrumb-current') || shellTitle)?.textContent?.trim().toLowerCase();
  const repeats = Boolean(shellName) && shellName === String(title ?? '').trim().toLowerCase();
  const crumbEl = shellName ? null : renderBreadcrumb(crumbs);
  if (crumbEl) left.appendChild(crumbEl);
  const heading = document.createElement(shellName ? 'h2' : 'h1');
  heading.className = repeats ? 'page-header-title sr-only' : 'page-header-title';
  heading.textContent = String(title ?? '');
  left.appendChild(heading);
  header.appendChild(left);

  const actions = document.createElement('div');
  actions.className = 'page-header-actions';
  const secondaryList = Array.isArray(secondary) ? secondary : (secondary ? [secondary] : []);
  secondaryList.slice(0, 2).forEach((spec) => {
    const node = actionNode(spec, 'secondary');
    if (node) actions.appendChild(node);
  });
  if (primary) {
    const primaryList = Array.isArray(primary) ? primary : [primary];
    primaryList.slice(0, 1).forEach((spec) => {
      const node = actionNode(spec, 'primary');
      if (node) actions.appendChild(node);
    });
  }
  if (actions.childElementCount) header.appendChild(actions);
  return header;
}

if (typeof window !== 'undefined') {
  window.confirmAction = confirmAction;
  window.undoToast = undoToast;
  window.moreMenu = moreMenu;
  window.pageHeader = pageHeader;
  window.renderBreadcrumb = renderBreadcrumb;
}
