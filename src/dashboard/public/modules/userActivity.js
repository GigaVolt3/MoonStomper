import { navigate } from '../app.js';

// Legacy route. ROUTE_ALIASES redirects user-activity to me-advanced; if the
// renderer is called directly it forwards to the canonical Developer page,
// which paints into #page-content.

async function renderUserActivity() {
  navigate('me-advanced');
}

export { renderUserActivity };
