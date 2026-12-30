// One request for everyone who needs the notification settings while the page
// starts (banners, voice panel, voice overlay). Null when signed out.
let inFlight = null;

export function loadNotificationSettings() {
  if (!inFlight) {
    inFlight = fetch('/api/notifications/settings', { credentials: 'include' })
      .then(async (res) => (res.ok ? (await res.json())?.settings || null : null))
      .catch(() => null);
    // Later calls ask again, so a change made meanwhile is seen.
    inFlight.then(() => setTimeout(() => { inFlight = null; }, 2000));
  }
  return inFlight;
}

export function forgetNotificationSettings() { inFlight = null; }
