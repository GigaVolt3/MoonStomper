import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, escHtml } from '../core.js';
import { navigate } from '../app.js';
import { delegate } from '../js/delegated.js';




delegate('click', {
  'user.keys.toggle': (element) => window.toggleUserKey(element.dataset.keyId, element.dataset.keyStatus, element),
  'user.keys.delete': (element) => window.deleteUserKey(element.dataset.keyId, element),
});

async function renderUserKeys() {
  setLoading();
  const data = await api('/api/user/keys');
  if (!data) return;

  const keys = data.keys || [];
  $('page-content').innerHTML = `
    <div class="page-header mb-2">
      <div>
        <div class="page-header-title">API Keys</div>
        <p class="page-header-sub">Contribute or manage API keys to keep the AI active and unlock premium models</p>
      </div>
    </div>

    <div class="flex gap-2" style="align-items: start; flex-wrap: wrap;">
      <!-- Left Column: Add Key & Guide -->
      <div class="guide-col">
        <div class="card">
          <div class="card-title mb-1">Contribute Groq API Key</div>
          <p class="text-secondary mb-2 text-sm" style="line-height: 1.4;">
            Getting a Groq API key is completely free. No credit card required. Visit the <a href="https://console.groq.com/" target="_blank" rel="noopener noreferrer" class="text-accent font-semibold link-underline">Groq Console</a> to generate one, then paste it below.
          </p>

          <form id="user-add-key-form" class="flex-col gap-6">
            <div class="form-group">
              <label for="user-new-api-key" class="form-label">Groq API Key</label>
              <input type="password" id="user-new-api-key" class="form-control" placeholder="gsk_..." required autocomplete="off" />
            </div>

            <button type="submit" id="user-submit-key-btn" class="btn btn-primary w-full" style="margin-top: 0.5rem;">
              Contribute Key
            </button>
          </form>
        </div>

        <details class="card" id="user-keys-help" style="border-top: 3px solid var(--purple);">
          <summary style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:.5rem;user-select:none;">
            <span class="card-title" style="font-size:0.95rem;display:flex;align-items:center;gap:.5rem;margin:0">How to get an API key</span>
            <span class="help-chevron" aria-hidden="true">▾</span>
          </summary>
          <ol class="step-list" style="margin-top:.75rem">
            <li>Visit the <a href="https://console.groq.com/" target="_blank" rel="noopener noreferrer" class="text-accent font-semibold link-underline">Groq Console</a> and log in or sign up.</li>
            <li>Go to <strong>API Keys</strong> in the sidebar.</li>
            <li>Click <strong>Create API Key</strong>, name it (e.g. <code>MoonStomper Bot</code>), and copy it.</li>
          </ol>
          <hr class="divider" style="margin:.75rem 0; opacity: 0.4;" />
          <div class="card-title mb-1" style="font-size:0.9rem;display:flex;align-items:center;gap:.5rem;color:var(--yellow)">
            <span>Crucial: Enable All Models</span>
          </div>
          <p class="text-secondary text-sm" style="line-height:1.4;margin-bottom:.5rem">
            By default, Groq restricts new API keys from using certain models. Follow these steps so MoonStomper can run correctly:
          </p>
          <ol class="step-list">
            <li>Click the <strong>Settings (gear)</strong> icon in the top-right corner of the Groq Console.</li>
            <li>Click on the <strong>Limits</strong> tab located specifically under the <strong>PROJECT</strong> section in the sidebar.</li>
            <li>Scroll down to the <strong>Allowed Models</strong> section and click <strong>Edit</strong>.</li>
            <li>Check and enable <strong>all available models</strong> (especially <code>openai/gpt-oss-20b</code>, <code>qwen/qwen3.6-27b</code>, and <code>openai/gpt-oss-120b</code>), then click <strong>Save</strong>!</li>
          </ol>
        </details>
      </div>

      <!-- Right Column: My Keys List -->
      <div class="keys-col">
        <div class="card">
          <div class="card-title mb-2">My Contributed Keys (${keys.length})</div>

          ${keys.length === 0 ? `
            <div class="empty-state">
              <div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg></div>
              <div class="empty-title">No API Keys Contributed</div>
              <div class="empty-sub">Enter a key on the left to activate your custom model selection.</div>
            </div>
          ` : `
            <div class="stack">
              ${keys.map(k => `
                <div class="key-card">
                  <div class="flex justify-between items-center">
                    <div>
                      <span class="font-bold text-primary">${escHtml(k.provider)}</span>
                      <span class="text-muted text-xs" style="margin-left: 0.5rem;">ID: ${escHtml(k.key_id)}</span>
                    </div>
                    <div class="flex gap-2 items-center">
                      ${badge(escHtml(k.status), k.status === 'ACTIVE' || k.status === 'active' ? 'green' : 'red')}
                    </div>
                  </div>

                  <div class="key-stats">
                    <div>
                      <div class="text-muted text-xs">Requests Helped</div>
                      <div class="font-bold text-secondary">
                        ${k.key_id === 'DEFAULT' ? 'System default pool' : fmt(k.requests_helped)}
                      </div>
                    </div>
                    <div>
                      <div class="text-muted text-xs">Tokens Contributed</div>
                      <div class="font-bold text-secondary">
                        ${k.key_id === 'DEFAULT' ? 'N/A' : fmt(k.tokens_contributed)}
                      </div>
                    </div>
                  </div>

                  <div class="text-muted text-xs" style="margin-top: 0.5rem; display: flex; justify-content: space-between; align-items: center;">
                    <span>Added ${ago(k.added_at)}</span>

                    ${k.key_id === 'DEFAULT' ? `
                      <span class="text-accent text-xs" style="font-style: italic;">Managed by Server Env</span>
                    ` : `
                      <div class="flex gap-2">
                        <button class="btn btn-sm ${k.status === 'ACTIVE' || k.status === 'active' ? 'btn-secondary' : 'btn-success'}" data-click="user.keys.toggle" data-key-id="${escHtml(k.key_id)}" data-key-status="${k.status === 'ACTIVE' || k.status === 'active' ? 'DISABLED' : 'ACTIVE'}">
                          ${k.status === 'ACTIVE' || k.status === 'active' ? 'Disable' : 'Enable'}
                        </button>
                        <button class="btn btn-sm btn-danger" data-click="user.keys.delete" data-key-id="${escHtml(k.key_id)}">
                          Delete
                        </button>
                      </div>
                    `}
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>
  `;


  const form = document.getElementById('user-add-key-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('user-new-api-key');
      const submitBtn = document.getElementById('user-submit-key-btn');
      const apiKey = input.value.trim();
      if (!apiKey) return;

      input.disabled = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Validating key...';

      try {
        const res = await api('/api/user/keys/submit', {
          method: 'POST',
          body: JSON.stringify({ apiKey, provider: 'groq' })
        });

        if (res && res.success) {
          toast('API Key contributed successfully', 'success');
          input.value = '';
          await renderUserKeys();
        } else {
          toast(res.error || 'Failed to submit API key.', 'error');
        }
      } catch (err) {
        toast('An error occurred while submitting key.', 'error');
      } finally {
        input.disabled = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Contribute Key';
      }
    });
  }
}

window.toggleUserKey = async function(keyId, newStatus, btnEl) {
  if (!(await showConfirmDialog(`Are you sure you want to ${newStatus === 'ACTIVE' ? 'enable' : 'disable'} this key?`))) return;


  const card = btnEl ? btnEl.closest('.key-card, .card-item') : null;
  const badgeEl = card ? card.querySelector('.badge') : null;
  const active = newStatus === 'ACTIVE';
  if (badgeEl) {
    badgeEl.textContent = active ? 'ACTIVE' : 'DISABLED';
    badgeEl.className = `badge badge-${active ? 'green' : 'red'}`;
  }
  if (btnEl) {
    btnEl.textContent = active ? 'Disable' : 'Enable';
    btnEl.disabled = true;
  }

  const res = await api('/api/user/keys/toggle', {
    method: 'POST',
    body: JSON.stringify({ keyId, status: newStatus })
  });
  if (res && res.success) {
    toast(`Key ${newStatus === 'ACTIVE' ? 'enabled' : 'disabled'} successfully.`, 'success');
    renderUserKeys();
  } else {
    toast(res.error || 'Failed to update key status.', 'error');
    renderUserKeys();
  }
};

window.deleteUserKey = async function(keyId, btnEl) {
  if (!(await showConfirmDialog('Are you sure you want to permanently delete this key? This action cannot be undone.'))) return;


  const card = btnEl ? btnEl.closest('.key-card, .card-item') : null;
  if (card) {
    card.style.transition = 'opacity 0.25s ease';
    card.style.opacity = '0.35';
  }

  const res = await api(`/api/user/keys/${keyId}`, {
    method: 'DELETE'
  });
  if (res && res.success) {
    if (card) card.remove();
    toast('Key deleted permanently.', 'success');
  } else {
    toast(res.error || 'Failed to delete key.', 'error');
    renderUserKeys();
  }
};



export { renderUserKeys };
