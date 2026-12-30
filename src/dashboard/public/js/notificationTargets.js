// Where opening a notification leads. Used by the inbox and the live banners,
// so both always open the same page. Returns null when there is nothing exact.
export function notificationTarget(row) {
  const link = row?.deepLink || {};
  const view = String(link.view || '').toLowerCase();
  const kind = String(row?.subType || row?.category || '').toLowerCase();
  const category = String(row?.category || '').toLowerCase();
  const conversationId = link.conversationId || row?.conversationId || row?.conversation?.id;

  if (conversationId) return `chat?tab=messages&dm=1&conversationId=${encodeURIComponent(conversationId)}`;
  if (view === 'messages' || category === 'dm') return 'chat?tab=messages&dm=1';
  if (view === 'chat') return 'chat?tab=servers';
  if (kind === 'membership_requests' || kind === 'server_join_request') return 'manage-members?tab=joining';
  if (kind === 'join_request_decisions' || kind === 'join_request_decision') return 'my-guild';
  if (view === 'tournament' || view === 'tournaments' || category === 'tournaments') return 'tournaments';
  if (view === 'event' || view === 'events' || category === 'events') return 'user-events';
  if (view === 'wiki' || category === 'wiki') return 'wiki';
  if (view === 'rewards' || view === 'guild-rewards' || category === 'rewards') return 'guild-rewards';
  if (view === 'profile') return 'user-profile';
  return null;
}
