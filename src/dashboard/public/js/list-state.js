import { escapeHtml } from './render-safe.js';








export function resolveListResponse(value) {
  if (Array.isArray(value)) {
    return { failed: false, items: value };
  }
  return { failed: true, items: [] };
}







export function listErrorHtml({ title, detail, retryLabel = 'Retry', retryAction }) {
  return `
    <div class="card list-error-card" role="alert">
      <div class="list-error-icon" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
      <h2 class="list-error-title">${escapeHtml(title)}</h2>
      <p class="list-error-detail">${escapeHtml(detail)}</p>
      <button type="button" class="btn btn-primary" data-click="${escapeHtml(retryAction)}">${escapeHtml(retryLabel)}</button>
    </div>
  `;
}


// DS6 shared state builders. Pure string helpers beside the legacy
// listErrorHtml API above; retry/next-step buttons use the delegated
// data-click convention (see js/delegated.js), never inline handlers.
// iconHtml is caller-trusted markup (inline SVG), like modal content.

export function emptyStateHtml({ title, detail = '', actionLabel = '', action = '', iconHtml = '' } = {}) {
  const actionBtn = actionLabel && action
    ? `<button type="button" class="btn btn-primary" data-click="${escapeHtml(action)}">${escapeHtml(actionLabel)}</button>`
    : '';
  return `
    <div class="empty-state">
      ${iconHtml ? `<div class="empty-icon" aria-hidden="true">${iconHtml}</div>` : ''}
      <div class="empty-title">${escapeHtml(title ?? '')}</div>
      ${detail ? `<p class="empty-sub">${escapeHtml(detail)}</p>` : ''}
      ${actionBtn}
    </div>
  `;
}

export function errorStateHtml({ title, detail = '', retryLabel = 'Retry', retryAction = '' } = {}) {
  const retryBtn = retryAction
    ? `<button type="button" class="btn btn-primary" data-click="${escapeHtml(retryAction)}">${escapeHtml(retryLabel)}</button>`
    : '';
  return `
    <div class="empty-state" role="alert">
      <div class="empty-icon" aria-hidden="true"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
      <div class="empty-title">${escapeHtml(title ?? '')}</div>
      ${detail ? `<p class="empty-sub">${escapeHtml(detail)}</p>` : ''}
      ${retryBtn}
    </div>
  `;
}

export const OFFLINE_BANNER_DEFAULT =
  "You're offline - showing saved data. Changes will send when you reconnect.";

export function offlineBannerHtml({ message = OFFLINE_BANNER_DEFAULT } = {}) {
  return `<div class="ds-banner" role="status"><span class="ds-banner-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"/><path d="M5 13a10 10 0 0 1 5.24-2.76"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg></span><span>${escapeHtml(message)}</span></div>`;
}

export function skeletonHtml({ lines = 6 } = {}) {
  const widths = ['40%', '100%', '85%', '60%'];
  const blocks = [];
  for (let i = 0; i < Math.max(1, lines); i += 1) {
    const height = i === lines - 1 ? '120px' : '16px';
    blocks.push(`<div class="skeleton-block" style="height:${height};width:${widths[i % widths.length]};margin-bottom:8px"></div>`);
  }
  return `<div class="skeleton-page" aria-hidden="true">${blocks.join('')}</div>`;
}

export function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export const EVENTS_LOAD_ERROR = {
  title: 'Could not load your events',
  detail: 'The events request failed. This is usually a server restart or a cold start, not an empty calendar - your events have not been lost.',
  retryLabel: 'Retry',
  retryAction: 'user.events.retry-load',
};
