import { State, $, escHtml, api, initIcons, toast, setLoading, openOverlay } from '../core.js';
import { navigate } from '../app.js';
import { offlineBannerHtml, isOffline } from '../js/list-state.js';

// M3/A11: Invitations inbox. Partner and disciple invitations are
// persisted by /api/invitations (shared with the Discord DM buttons).
// Guild join approvals reuse the existing server join-request endpoints;
// nothing here invents a new join flow.
//
//   GET  /api/invitations
//   POST /api/invitations/:id/accept|decline|cancel|resend
//   POST /api/guild/:guildId/join-requests/:id/approve|reject

function initials(name) {
  const clean = String(name || '').trim();
  return clean ? clean.slice(0, 2).toUpperCase() : '?';
}

function daysLeft(timestamp) {
  const ms = Number(timestamp || 0) - Date.now();
  if (!ms || ms <= 0) return 'Expired';
  const days = Math.ceil(ms / 86400000);
  return days <= 1 ? 'Expires today' : `Expires in ${days} days`;
}

function isoDay(timestamp) {
  const ms = Number(timestamp || 0);
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function typeChip(type) {
  return type === 'partner'
    ? '<span class="chip chip-brand">Partner</span>'
    : '<span class="chip chip-info">Disciple</span>';
}

function statusChip(status) {
  const map = {
    pending: ['chip-warning', 'Waiting'],
    accepted: ['chip-success', 'Accepted'],
    declined: ['chip', 'Declined'],
    cancelled: ['chip', 'Cancelled'],
    expired: ['chip', 'Expired'],
    approved: ['chip-success', 'Approved'],
    rejected: ['chip-danger', 'Rejected'],
  };
  const [cls, label] = map[status] || ['chip', status || 'Unknown'];
  return `<span class="chip ${cls}">${escHtml(label)}</span>`;
}

function incomingRow(invite) {
  const name = invite.inviter?.name || 'Member';
  return `
    <div class="me-row me-invite-row" role="listitem" data-invite="${escHtml(invite.id)}">
      <span class="me-avatar me-invite-avatar" aria-hidden="true">${escHtml(initials(name))}</span>
      <span class="me-row-main">
        <span class="me-row-title">${escHtml(invite.type === 'partner' ? `Partner invite from ${name}` : `Disciple invite from ${name}`)}</span>
        <span class="me-row-desc">${escHtml(daysLeft(invite.expiresAt))} &middot; Waiting for your answer</span>
      </span>
      ${typeChip(invite.type)}
      <span class="me-invite-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-invite-accept="${escHtml(invite.id)}" aria-label="Accept invitation from ${escHtml(name)}">Accept</button>
        <button type="button" class="btn btn-ghost btn-sm" data-invite-decline="${escHtml(invite.id)}" aria-label="Decline invitation from ${escHtml(name)}">Decline</button>
      </span>
    </div>`;
}

function outgoingRow(invite) {
  const name = invite.invitee?.name || 'Member';
  const pending = invite.status === 'pending';
  return `
    <div class="me-row me-invite-row" role="listitem" data-invite-out="${escHtml(invite.id)}">
      <span class="me-avatar me-invite-avatar me-invite-avatar-muted" aria-hidden="true">${escHtml(initials(name))}</span>
      <span class="me-row-main">
        <span class="me-row-title">${escHtml(invite.type === 'partner' ? `Partner invite sent to ${name}` : `Disciple invite sent to ${name}`)}</span>
        <span class="me-row-desc">${escHtml(pending ? `${daysLeft(invite.expiresAt)} · No reply yet` : `Sent ${isoDay(invite.createdAt)}`)}</span>
      </span>
      ${statusChip(invite.status)}
      ${pending ? `<span class="me-invite-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-invite-resend="${escHtml(invite.id)}" aria-label="Resend invitation to ${escHtml(name)}">Resend</button>
        <button type="button" class="btn btn-ghost btn-sm" data-invite-cancel="${escHtml(invite.id)}" aria-label="Cancel invitation to ${escHtml(name)}">Cancel</button>
      </span>` : ''}
    </div>`;
}

function approvalRow(request) {
  return `
    <div class="me-row me-invite-row" role="listitem" data-join-request="${escHtml(request.id)}">
      <span class="me-avatar me-invite-avatar me-invite-avatar-muted" aria-hidden="true">${escHtml(initials(request.userName))}</span>
      <span class="me-row-main">
        <span class="me-row-title">Join request from ${escHtml(request.userName)}</span>
        <span class="me-row-desc">${escHtml(request.guildName)}${request.reason ? ` &middot; ${escHtml(request.reason)}` : ''} &middot; Applied ${escHtml(isoDay(request.createdAt))}</span>
      </span>
      <span class="me-invite-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-join-approve="${escHtml(request.id)}" data-guild="${escHtml(request.guildId)}" aria-label="Approve ${escHtml(request.userName)} for ${escHtml(request.guildName)}">Approve</button>
        <button type="button" class="btn btn-ghost btn-sm" data-join-reject="${escHtml(request.id)}" data-guild="${escHtml(request.guildId)}" aria-label="Decline ${escHtml(request.userName)} for ${escHtml(request.guildName)}">Decline</button>
      </span>
    </div>`;
}

function myRequestRow(request) {
  const invite = request.inviteUrl && request.status === 'approved'
    ? `<a class="btn btn-secondary btn-sm" href="${escHtml(request.inviteUrl)}" target="_blank" rel="noopener">Open invite</a>`
    : '';
  return `
    <div class="me-row me-invite-row" role="listitem">
      <span class="me-avatar me-invite-avatar me-invite-avatar-muted" aria-hidden="true">${escHtml(initials(request.guildName))}</span>
      <span class="me-row-main">
        <span class="me-row-title">${escHtml(request.guildName)}</span>
        <span class="me-row-desc">${escHtml(request.decisionReason || request.reason || 'Guild join request')}</span>
      </span>
      ${statusChip(request.status)}
      ${invite}
    </div>`;
}

function emptyBlock(title, detail, actionLabel, actionPage) {
  return `<div class="me-empty">
    <span class="me-empty-icon" aria-hidden="true"><i data-lucide="gift"></i></span>
    <h2>${escHtml(title)}</h2>
    <p class="me-muted me-xs">${escHtml(detail)}</p>
    ${actionLabel ? `<button type="button" class="btn btn-secondary" data-invite-go="${escHtml(actionPage)}">${escHtml(actionLabel)}</button>` : ''}
  </div>`;
}

function renderPage(data) {
  const pc = $('page-content');
  if (!pc) return;
  const incoming = Array.isArray(data.incoming) ? data.incoming.filter((i) => i.status === 'pending') : [];
  const outgoing = Array.isArray(data.outgoing) ? data.outgoing : [];
  const history = outgoing.filter((i) => i.status !== 'pending');
  const pendingOut = outgoing.filter((i) => i.status === 'pending');
  const approvals = Array.isArray(data.joinRequests?.approvals) ? data.joinRequests.approvals : [];
  const mine = Array.isArray(data.joinRequests?.mine) ? data.joinRequests.mine : [];
  const waiting = Number(data.counts?.total || incoming.length + approvals.length);
  const isAdmin = State.user?.role === 'server_admin' || State.user?.role === 'owner';

  pc.innerHTML = `
    <div class="me-page">
      <div class="page-head">
        <div class="me-head-row">
          <div>
            <h1>Invitations</h1>
            <p>Partner, disciple and guild invites waiting for your answer.</p>
          </div>
          <span class="chip ${waiting > 0 ? 'chip-danger' : 'chip-success'}">${waiting > 0 ? `${waiting} waiting` : 'All caught up'}</span>
        </div>
      </div>
      ${isOffline() ? offlineBannerHtml({ message: "You're offline - showing the last invitations we loaded." }) : ''}

      <section class="me-card" aria-labelledby="inv-in">
        <h2 id="inv-in">Invites to you</h2>
        ${incoming.length
          ? `<div class="me-list" role="list">${incoming.map(incomingRow).join('')}</div>`
          : emptyBlock('No invitations waiting', 'Partner and disciple invites from other players appear here.', 'Open your profile', 'user-profile')}
      </section>

      <section class="me-card" aria-labelledby="inv-out">
        <h2 id="inv-out">Invites you sent</h2>
        ${pendingOut.length
          ? `<div class="me-list" role="list">${pendingOut.map(outgoingRow).join('')}</div>`
          : emptyBlock('No pending invites', 'Send partner or disciple invites from your profile.', 'Open your profile', 'user-profile')}
        ${history.length ? `<details class="me-details"><summary>Past invites (${history.length})</summary><div class="me-list" role="list">${history.map(outgoingRow).join('')}</div></details>` : ''}
      </section>

      ${isAdmin ? `<section class="me-card" aria-labelledby="inv-join">
        <div class="me-sec-head"><h2 id="inv-join">Join approvals</h2><span class="chip chip-warning">Admins</span></div>
        <p class="me-muted me-xs">Guild join requests for servers you manage. Approving adds the player as a member.</p>
        ${approvals.length
          ? `<div class="me-list" role="list">${approvals.map(approvalRow).join('')}</div>`
          : emptyBlock('No join requests', 'New join requests from your guilds appear here.', '', '')}
      </section>` : ''}

      <section class="me-card" aria-labelledby="inv-mine">
        <h2 id="inv-mine">Your guild requests</h2>
        ${mine.length
          ? `<div class="me-list" role="list">${mine.map(myRequestRow).join('')}</div>`
          : emptyBlock('No guild requests', 'Find a guild in Me > My guild and send a join request.', 'Find a guild', 'me-guild')}
      </section>

      <details class="me-card me-details">
        <summary>Invite limits and expiry</summary>
        <p class="me-muted me-xs">You can have 1 partner (Velvet Shade members can have up to 5 when every partner is also Velvet Shade) and up to 5 disciples. Invites expire after 7 days. Accepting a partner or disciple invite links both profile cards, and either player can remove the link later from Profile.</p>
        <div class="me-actions">
          <button type="button" class="btn btn-secondary" data-invite-go="user-profile">Manage profile links</button>
          <button type="button" class="btn btn-ghost" data-invite-go="me-guild">My guild</button>
        </div>
      </details>
    </div>`;

  if (waiting > 0) {
    pc.querySelector('.page-head .chip')?.setAttribute('aria-label', `${waiting} invitations waiting`);
  }
  initIcons?.(pc);
}

function showError(retry) {
  const pc = $('page-content');
  if (!pc) return;
  pc.innerHTML = `
    <div class="me-page">
      <div class="page-head"><h1>Invitations</h1><p>Partner, disciple and guild invites waiting for your answer.</p></div>
      <div class="me-card" role="alert">
        <h2>Could not load invitations</h2>
        <p class="me-muted">The server did not answer. Nothing was accepted or declined.</p>
        <button type="button" class="btn btn-primary" id="invitations-retry">Retry</button>
      </div>
    </div>`;
  $('invitations-retry')?.addEventListener('click', retry);
}

async function action(button, path, body, successMessage) {
  if (button) button.disabled = true;
  const res = await api(path, { method: 'POST', body: JSON.stringify(body || {}) }).catch((err) => ({ error: err?.message }));
  if (res && (res.success || res.status)) {
    toast(successMessage, 'success');
    return true;
  }
  toast(res?.error || 'That action did not complete. Try again.', 'error');
  if (button) button.disabled = false;
  return false;
}

function confirmAccept(invite, onConfirm) {
  const name = invite.inviter?.name || 'this player';
  openOverlay({
    title: invite.type === 'partner' ? `Accept partner invite from ${name}` : `Accept disciple invite from ${name}`,
    bodyHtml: `<p>This links your profile cards with ${escHtml(name)}.</p>
      <p class="me-muted me-xs">Either of you can remove the link later from Profile. It does not change your guild or rewards.</p>`,
    confirmLabel: 'Accept invite',
    cancelLabel: 'Not yet',
    onConfirm,
  });
}

function confirmRejectJoin(button) {
  const name = button?.closest('[data-join-request]')?.querySelector('.me-row-title')?.textContent || 'this player';
  openOverlay({
    title: 'Decline join request',
    bodyHtml: `<p>Tell ${escHtml(name)} why, or leave it blank. The reason is sent with the decision.</p>
      <div class="me-field"><label for="join-reject-reason">Reason (optional)</label>
      <textarea id="join-reject-reason" class="input" maxlength="200" rows="3" placeholder="Roster is full this week"></textarea></div>`,
    confirmLabel: 'Decline request',
    cancelLabel: 'Keep pending',
    danger: true,
    onConfirm: async () => {
      const reason = String($('join-reject-reason')?.value || '').trim() || 'Declined by administrator';
      const ok = await action(button, `/api/guild/${encodeURIComponent(button.dataset.guild)}/join-requests/${encodeURIComponent(button.dataset.joinReject)}/reject`, { reason }, 'Join request declined.');
      if (ok) await renderInvitations();
      return ok;
    },
  });
}

export async function renderInvitations() {
  setLoading();
  let data = null;
  try {
    data = await api('/api/invitations');
  } catch {
    data = null;
  }
  if (!data || data.success === false) {
    showError(renderInvitations);
    return;
  }
  renderPage(data);

  const pc = $('page-content');
  if (!pc) return;

  pc.querySelectorAll('[data-invite-go]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.inviteGo));
  });

  const byId = new Map((data.incoming || []).map((i) => [String(i.id), i]));

  pc.querySelectorAll('[data-invite-accept]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const invite = byId.get(String(btn.dataset.inviteAccept));
      if (!invite) return;
      confirmAccept(invite, async () => {
        const ok = await action(btn, `/api/invitations/${encodeURIComponent(invite.id)}/accept`, {}, 'Invitation accepted.');
        if (ok) await renderInvitations();
        return ok;
      });
    });
  });

  pc.querySelectorAll('[data-invite-decline]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await action(btn, `/api/invitations/${encodeURIComponent(btn.dataset.inviteDecline)}/decline`, {}, 'Invitation declined.');
      if (ok) await renderInvitations();
    });
  });

  pc.querySelectorAll('[data-invite-resend]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await action(btn, `/api/invitations/${encodeURIComponent(btn.dataset.inviteResend)}/resend`, {}, 'Invitation resent.');
      if (ok) await renderInvitations();
    });
  });

  pc.querySelectorAll('[data-invite-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await action(btn, `/api/invitations/${encodeURIComponent(btn.dataset.inviteCancel)}/cancel`, {}, 'Invitation cancelled.');
      if (ok) await renderInvitations();
    });
  });

  pc.querySelectorAll('[data-join-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await action(btn, `/api/guild/${encodeURIComponent(btn.dataset.guild)}/join-requests/${encodeURIComponent(btn.dataset.joinApprove)}/approve`, {}, 'Join request approved.');
      if (ok) await renderInvitations();
    });
  });

  pc.querySelectorAll('[data-join-reject]').forEach((btn) => {
    btn.addEventListener('click', () => confirmRejectJoin(btn));
  });
}
