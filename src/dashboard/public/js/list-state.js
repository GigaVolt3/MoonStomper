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


export const EVENTS_LOAD_ERROR = {
  title: 'Could not load your events',
  detail: 'The events request failed. This is usually a server restart or a cold start, not an empty calendar - your events have not been lost.',
  retryLabel: 'Retry',
  retryAction: 'user.events.retry-load',
};
