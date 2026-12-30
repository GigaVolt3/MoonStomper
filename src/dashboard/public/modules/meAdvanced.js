import { State, $, escHtml, api, initIcons, toast, setLoading, showDestructiveConfirm, ago } from '../core.js';
import { navigate } from '../app.js';
import { pageHeader } from '../js/ui-kit.js';
import { sortNewestFirst, firstDateMs } from './dateSort.js';

// M6: one Developer page (legacy me > Advanced, also embedded in
// Me > Settings > Developer) with the kept sections - AI memories, command
// activity and API keys - plus notification diagnostics/reset controls.
// Key values are never rendered after save; only provider and usage.

function memoryRow(memory, index) {
  const obj = typeof memory === 'object' ? memory : { text: String(memory) };
  const text = obj.text || obj.fact || String(memory);
  return `<div class="me-row">
    <span class="me-row-icon" aria-hidden="true"><i data-lucide="brain"></i></span>
    <span class="me-row-main"><span class="me-row-title">${escHtml(text)}</span><span class="me-row-desc">${obj.type ? `${escHtml(String(obj.type))} &middot; ` : ''}Importance ${escHtml(String(obj.importance || 5))}/10${obj.usage_count ? ` &middot; Used ${escHtml(String(obj.usage_count))} times` : ''}</span></span>
    <span class="chip">${index + 1}</span>
  </div>`;
}

function progressRow(label, value, max, detail) {
  const pct = max > 0 ? Math.min(100, Math.max(3, Math.round((Number(value || 0) / max) * 100))) : 0;
  return `<div class="me-row"><span class="me-row-main"><span class="me-row-title">${escHtml(label)}</span><span class="me-progress" role="img" aria-label="${escHtml(label)} ${escHtml(String(value || 0))}"><i style="width:${pct}%"></i></span><span class="me-row-desc">${escHtml(detail)}</span></span></div>`;
}

function keyRow(key) {
  const id = String(key.key_id || '');
  const isDefault = id === 'DEFAULT';
  const active = String(key.status || '').toLowerCase() === 'active';
  return `<div class="me-row me-key-row">
    <span class="me-row-icon" aria-hidden="true"><i data-lucide="key"></i></span>
    <span class="me-row-main">
      <span class="me-row-title">${escHtml(String(key.provider || 'Groq'))}${isDefault ? ' (system pool)' : ''}</span>
      <span class="me-row-desc">Used ${escHtml(String(key.requests_helped || 0))} times${key.tokens_contributed ? ` &middot; ${escHtml(String(key.tokens_contributed))} tokens` : ''}${key.added_at ? ` &middot; Added ${escHtml(ago(key.added_at))}` : ''}</span>
    </span>
    <span class="chip ${active ? 'chip-success' : ''}">${active ? 'Enabled' : 'Disabled'}</span>
    ${isDefault ? '<span class="chip chip-info">System</span>' : `
      <button type="button" class="btn btn-secondary btn-sm" data-key-toggle="${escHtml(id)}" data-status="${active ? 'DISABLED' : 'ACTIVE'}">${active ? 'Disable' : 'Enable'}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-key-delete="${escHtml(id)}" aria-label="Delete API key">Delete</button>`}
  </div>`;
}

async function loadDeveloperData() {
  const [memoryRes, commandRes, keysRes, diagRes] = await Promise.allSettled([
    api('/api/user/memory'),
    api('/api/user/commands'),
    api('/api/user/keys'),
    api('/api/notifications/diag'),
  ]);
  const memories = memoryRes.status === 'fulfilled' ? (memoryRes.value?.memories || []) : [];
  const commands = commandRes.status === 'fulfilled' ? commandRes.value : null;
  const keys = keysRes.status === 'fulfilled' ? (keysRes.value?.keys || []) : [];
  const diag = diagRes.status === 'fulfilled' ? (diagRes.value || {}) : {};
  const failures = [memoryRes, commandRes, keysRes].filter((r) => r.status === 'rejected' || !r.value).length;
  return { memories, commands, keys, diag, failures };
}

function developerInnerHtml(d) {
  const { memories, commands, keys, diag, failures } = d;
  const history = sortNewestFirst(
    commands?.history || [],
    (h) => firstDateMs(h, ['timestamp', 'created_at', 'createdAt', 'updated_at', 'updatedAt']),
    (h) => String(h?.id ?? `${h?.timestamp ?? ''}:${h?.command_name ?? ''}`)
  );
  const totals = commands?.totals || {};
  const topCommands = commands?.topCommands || [];
  const total = Number(totals.total || 0);
  const successRate = total ? `${Math.round((Number(totals.successes || 0) / total) * 100)}%` : '-';
  const maxTop = Math.max(1, ...topCommands.map((c) => Number(c.count || 0)));
  const shownHistory = history.slice(0, 50);
  const historyLabel = shownHistory.length === history.length
    ? `${shownHistory.length} commands`
    : `showing ${shownHistory.length} of ${history.length}`;

  return `${failures ? '<div class="me-alert is-warning" role="status"><span>Some Developer data could not load. The sections below show what the server returned.</span></div>' : ''}
    <div class="me-grid">
      <div class="me-page">
        <section class="me-card">
          <div class="me-sec-head"><h2>AI memories</h2><span class="chip">${memories.length}</span></div>
          <p class="me-muted me-xs">Things the Assistant remembers to help you. Chat history is not stored here.</p>
          <div class="me-list">
            ${memories.length ? memories.map(memoryRow).join('') : '<p class="me-muted me-xs">No memories yet. Chat with the Assistant and it will start remembering useful facts.</p>'}
          </div>
          ${memories.length ? '' : '<div class="me-actions"><button type="button" class="btn btn-secondary" id="adv-open-chat">Open Assistant chat</button></div>'}
          <p class="me-help">Memory editing is not available on the website yet. Memories can be cleared by the Assistant when they go stale.</p>
        </section>

        <section class="me-card">
          <div class="me-sec-head"><h2>Command activity</h2><span class="chip chip-info">${total} this month</span></div>
          <div class="me-list">
            ${progressRow('Total commands', total, Math.max(total, 1), total ? `${successRate} success rate` : 'None yet')}
            ${topCommands.length ? topCommands.map((c) => progressRow(`/${c.command_name}`, c.count, maxTop, `${c.count} ${Number(c.count) === 1 ? 'use' : 'uses'}`)).join('') : '<p class="me-muted me-xs">No commands run yet.</p>'}
          </div>
          ${history.length ? `<details class="me-details" open><summary>Recent activity (${historyLabel})</summary>
            <div class="table-wrap"><table><thead><tr><th scope="col">Command</th><th scope="col">Status</th><th scope="col">When</th></tr></thead><tbody>
              ${shownHistory.map((h) => `<tr><td class="mono">/${escHtml(h.command_name)}</td><td>${h.success ? '<span class="chip chip-success">Success</span>' : '<span class="chip chip-danger">Failed</span>'}</td><td class="me-muted">${escHtml(ago(h.timestamp))}</td></tr>`).join('')}
            </tbody></table></div>
          </details>` : ''}
        </section>
      </div>

      <div class="me-page">
        <section class="me-card">
          <div class="me-sec-head"><h2>API keys</h2><span class="chip chip-success">Encrypted</span></div>
          <p class="me-muted me-xs">Keys are stored encrypted and used by the Assistant. Key values are never shown again after saving.</p>
          <div class="me-list">${keys.length ? sortNewestFirst(keys, (k) => firstDateMs(k, ['added_at', 'addedAt', 'created_at', 'createdAt', 'updated_at', 'updatedAt']), (k) => String(k?.key_id ?? k?.id ?? '')).map(keyRow).join('') : '<p class="me-muted me-xs">No API keys yet.</p>'}</div>
          <form id="adv-key-form" class="me-page" style="gap:12px">
            <div class="me-field">
              <label for="adv-key-value">API key</label>
              <input id="adv-key-value" class="input me-code" type="password" autocomplete="off" placeholder="Paste key here" required />
              <span class="me-help">Never paste a key into chat. Deleting it stops Assistant calls with it.</span>
            </div>
            <div><button type="submit" class="btn btn-secondary" id="adv-key-submit">Add API key</button></div>
          </form>
        </section>

        <section class="me-card">
          <div class="me-sec-head"><h2>Notification diagnostics</h2><span class="chip ${diag.tokenCount ? 'chip-success' : ''}">${diag.tokenCount ? 'Configured' : 'No devices'}</span></div>
          <div class="me-list">
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Push delivery</span><span class="me-row-desc">${diag.fcmConfigured ? 'Firebase push is configured on the server.' : 'Firebase push is not configured on the server.'}</span></span></div>
            <div class="me-row"><span class="me-row-main"><span class="me-row-title">Registered devices</span><span class="me-row-desc">${Number(diag.tokenCount || 0)} device${Number(diag.tokenCount || 0) === 1 ? '' : 's'}</span></span></div>
          </div>
          <div class="me-actions">
            <button type="button" class="btn btn-secondary" id="adv-diag-copy">Copy diagnostics</button>
            <button type="button" class="btn btn-ghost" id="adv-open-notification-settings">Notification settings</button>
          </div>
          <p class="me-help">Resetting restores the defaults for every notification setting. It does not change your profile, guild, chat history or inbox.</p>
          <div><button type="button" class="btn btn-danger" id="adv-notif-reset">Reset notification settings</button></div>
        </section>
      </div>
    </div>`;
}

function wireDeveloper(root, d, refresh) {
  const q = (selector) => root.querySelector(selector);
  q('#adv-open-chat')?.addEventListener('click', () => navigate('chat'));
  q('#adv-open-notification-settings')?.addEventListener('click', () => navigate('notification-settings'));

  root.querySelectorAll('[data-key-toggle]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const res = await api('/api/user/keys/toggle', {
        method: 'POST',
        body: JSON.stringify({ keyId: btn.getAttribute('data-key-toggle'), status: btn.getAttribute('data-status') }),
      }).catch(() => null);
      if (res?.success) { toast('API key updated.', 'success'); await refresh(); }
      else { toast(res?.error || 'Could not update the key.', 'error'); btn.disabled = false; }
    });
  });

  root.querySelectorAll('[data-key-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const keyId = btn.getAttribute('data-key-delete');
      const ok = await showDestructiveConfirm({
        title: 'Delete this API key?',
        body: 'The Assistant stops using this key until you add a new one.',
        losses: ['Assistant calls that depend on this key', 'The key cannot be recovered from MoonStomper'],
        confirmLabel: 'Delete key',
      });
      if (!ok) return;
      const res = await api(`/api/user/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' }).catch(() => null);
      if (res?.success) { toast('API key deleted.', 'success'); await refresh(); }
      else toast(res?.error || 'Could not delete the key.', 'error');
    });
  });

  q('#adv-key-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = q('#adv-key-value');
    const value = String(input?.value || '').trim();
    if (!value) return;
    const submit = q('#adv-key-submit');
    if (submit) { submit.disabled = true; submit.textContent = 'Validating key...'; }
    const res = await api('/api/user/keys/submit', {
      method: 'POST',
      body: JSON.stringify({ apiKey: value, provider: 'groq' }),
    }).catch(() => null);
    if (submit) { submit.disabled = false; submit.textContent = 'Add API key'; }
    if (res?.success) {
      if (input) input.value = '';
      toast('API key added.', 'success');
      await refresh();
    } else {
      toast(res?.error || 'Could not add the API key.', 'error');
    }
  });

  const diag = d.diag || {};
  const diagText = () => JSON.stringify({
    generatedAt: new Date().toISOString(),
    appVersion: (typeof window !== 'undefined' && window.APP_VERSION) || 'web',
    pushConfigured: Boolean(diag.fcmConfigured),
    deviceCount: Number(diag.tokenCount || 0),
    tokens: (diag.tokens || []).map((t) => ({ platform: t.platform, deviceId: t.deviceId, updatedAt: t.updatedAt })),
  }, null, 2);

  q('#adv-diag-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(diagText());
      toast('Diagnostics copied. Paste them in your support message.', 'success');
    } catch {
      toast('Could not copy diagnostics on this device.', 'error');
    }
  });

  q('#adv-notif-reset')?.addEventListener('click', async () => {
    const ok = await showDestructiveConfirm({
      title: 'Reset all notification settings?',
      body: 'Every setting on the notification settings page returns to its default. Your profile, guild, inbox and chat history are not changed.',
      losses: ['Categories, channels, quiet hours, sounds and voice overlay settings'],
      confirmLabel: 'Reset all settings',
    });
    if (!ok) return;
    const res = await api('/api/notifications/settings/reset', { method: 'POST' }).catch(() => null);
    if (res?.success) toast('Notification settings reset to defaults.', 'success');
    else toast(res?.error || 'Could not reset notification settings.', 'error');
  });
}

// Shared loader/mounter used by the Settings page's Developer section and by
// the standalone Developer page. Paints only into its own root, and never
// after that root has been detached or the route changed.
export async function mountDeveloper(root, { isActive, onRefresh } = {}) {
  if (!root) return;
  const active = () => root.isConnected && (typeof isActive !== 'function' || isActive());
  const paint = (data, refresh) => {
    if (!active()) return;
    root.innerHTML = developerInnerHtml(data);
    wireDeveloper(root, data, refresh);
    initIcons?.(root);
  };
  const refresh = async () => {
    if (!active()) return;
    if (typeof onRefresh === 'function') { await onRefresh(); return; }
    const next = await loadDeveloperData();
    if (!active()) return;
    paint(next, refresh);
  };
  const data = await loadDeveloperData();
  if (!active()) return;
  paint(data, refresh);
}

export async function renderMeAdvanced() {
  setLoading();
  const data = await loadDeveloperData();
  const pc = $('page-content');
  if (!pc) return;
  if (State.currentPage && State.currentPage !== 'me-advanced') return;

  pc.innerHTML = `
    <div class="me-page">
      <div id="adv-header"></div>
      <div id="adv-body"></div>
    </div>`;

  const header = pageHeader({
    title: 'Developer',
  });
  if (header) {
    const sub = document.createElement('p');
    sub.className = 'page-header-sub';
    sub.textContent = 'API keys, AI memories, command activity and notification diagnostics for power users.';
    header.querySelector('.page-header-main')?.appendChild(sub);
    $('adv-header')?.replaceWith(header);
  }

  const root = $('adv-body');
  const isActive = () => root?.isConnected && (!State.currentPage || State.currentPage === 'me-advanced');
  if (root) {
    const refresh = async () => {
      if (!isActive()) return;
      const next = await loadDeveloperData();
      if (!isActive()) return;
      root.innerHTML = developerInnerHtml(next);
      wireDeveloper(root, next, refresh);
      initIcons?.(root);
    };
    root.innerHTML = developerInnerHtml(data);
    wireDeveloper(root, data, refresh);
  }
  initIcons?.(pc);
}
