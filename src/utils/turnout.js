// One definition of event/tournament participant turnout, with named states.
//
// Turnout used to be counted four ways across cards, exports and the sync
// service: accepted-AND-approved, the same plus pending, bare
// status === 'accepted', and every row. Those are now named states:
//   'approved'  — signed up AND approval approved (confirmed turnout)
//   'accepted'  — signed up, regardless of approval
//   'pending'   — awaiting approval (any row status)
//   'all'       — every row (roster/exports)
// plus the per-status shapes the tournament card needs: waitlist, tentative,
// late, absent. Rows without an explicit approval_status read as 'approved',
// matching every existing filter. Pure functions: no DB, no env, safe to
// import from the dashboard, the bot and the sync service alike.

export function participantsInState(participants, state = 'approved') {
  const list = participants || [];
  if (state === 'all') return list;
  if (state === 'accepted') return list.filter(p => p.status === 'accepted');
  if (state === 'approved') return list.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  if (state === 'pending') return list.filter(p => (p.approval_status || 'approved') === 'pending');
  if (state === 'waitlist' || state === 'tentative' || state === 'late' || state === 'absent') {
    return list.filter(p => p.status === state);
  }
  throw new Error(`Unknown turnout state '${state}'`);
}

export function turnoutSummary(participants) {
  const list = participants || [];
  return {
    accepted: participantsInState(list, 'accepted').length,
    approved: participantsInState(list, 'approved').length,
    pending: participantsInState(list, 'pending').length,
    all: list.length,
    waitlist: participantsInState(list, 'waitlist').length,
    tentative: participantsInState(list, 'tentative').length,
    late: participantsInState(list, 'late').length,
    absent: participantsInState(list, 'absent').length
  };
}
