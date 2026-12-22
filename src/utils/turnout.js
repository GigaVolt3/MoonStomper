
export function participantsInState(participants, state = 'approved') {
  const list = participants || [];
  if (state === 'all') return list;
  if (state === 'accepted') return list.filter(p => p.status === 'accepted');
  if (state === 'approved') return list.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
  if (state === 'pending') return list.filter(p => (p.approval_status || 'approved') === 'pending');
  if (state === 'waitlist' || state === 'tentative' || state === 'late' || state === 'absent' || state === 'declined') {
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
    absent: participantsInState(list, 'absent').length,
    declined: participantsInState(list, 'declined').length
  };
}
