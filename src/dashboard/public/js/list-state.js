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
      <div class="list-error-icon" aria-hidden="true">⚠️</div>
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
