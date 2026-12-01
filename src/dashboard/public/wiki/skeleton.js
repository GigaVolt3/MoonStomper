import { delegate } from '../js/delegated.js';




var retryCallbacks = new Map();
var retrySeq = 0;

delegate('click', {
  'wiki.skeleton.retry': function (el) {
    var fn = retryCallbacks.get(el.getAttribute('data-retry-id'));
    if (typeof fn === 'function') fn();
  }
});

export function renderSkeleton(type) {
  switch (type) {
    case 'page':
      return '<div class="wiki-skeleton wiki-skeleton-page">' +
        '<div class="wiki-skeleton-hero"><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div></div>' +
        '<div class="wiki-skeleton-body"><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-md"></div></div>' +
        '</div>';
    case 'card':
      return '<div class="wiki-skeleton wiki-skeleton-card"><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div></div>';
    case 'table':
      return '<div class="wiki-skeleton wiki-skeleton-table"><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-lg"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div></div>';
    case 'sidebar':
      return '<div class="wiki-skeleton wiki-skeleton-sidebar">' +
        '<div class="wiki-skeleton-line wiki-skeleton-line-md"></div>' +
        '<div class="wiki-skeleton-line wiki-skeleton-line-sm"></div>' +
        '<div class="wiki-skeleton-line wiki-skeleton-line-sm"></div>' +
        '<div class="wiki-skeleton-line wiki-skeleton-line-md"></div>' +
        '<div class="wiki-skeleton-line wiki-skeleton-line-sm"></div>' +
        '</div>';
    default:
      return '<div class="wiki-skeleton"><div class="wiki-skeleton-line wiki-skeleton-line-md"></div><div class="wiki-skeleton-line wiki-skeleton-line-sm"></div></div>';
  }
}

export function renderErrorState(message, retryFn) {
  var retryHtml = '';
  if (retryFn) {
    var retryId = 'wiki-retry-' + (++retrySeq);
    retryCallbacks.set(retryId, retryFn);
    retryHtml = '<button class="btn btn-secondary btn-sm" data-click="wiki.skeleton.retry" data-retry-id="' + retryId + '">Retry</button>';
  }
  return '<div class="wiki-error-state">' +
    '<svg width="40" height="40" fill="none" stroke="var(--red, #ef4444)" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg>' +
    '<h3>Something went wrong</h3>' +
    '<p>' + (message || 'An unexpected error occurred.') + '</p>' +
    retryHtml +
    '</div>';
}

export function renderEmptyState(icon, title, description) {
  return '<div class="wiki-empty-state">' +
    '<div class="wiki-empty-icon">' + (icon || '📝') + '</div>' +
    '<h3>' + (title || 'Nothing here yet') + '</h3>' +
    '<p>' + (description || '') + '</p>' +
    '</div>';
}
