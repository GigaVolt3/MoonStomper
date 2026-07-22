import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, syncHUD } from '../core.js';
import { navigate } from '../app.js';

async function renderUserKeys() {
  setLoading();
  // Sync global player HUD
  syncHUD();
  const data = await api('/api/user/keys');
  if (!data) return;

  const keys = data.keys || [];
  $('page-content').innerHTML = `
    <div class="section-header mb-2">
      <div>
        <div class="section-title">🔑 API Keys Manager</div>
        <div class="section-sub">Contribute or manage API keys to keep the AI active and unlock premium models</div>
      </div>
    </div>

    <div class="flex gap-2" style="align-items: start; flex-wrap: wrap;">
      <!-- Left Column: Add Key & Guide -->
      <div style="flex: 1 1 300px; max-width: 450px; display: flex; flex-direction: column; gap: 1rem;">
        <div class="card">
          <div class="card-title mb-1">➕ Contribute Groq API Key</div>
          <p class="text-secondary mb-2" style="font-size: 0.82rem; line-height: 1.4;">
            Getting a Groq API key is completely free. No credit card required. Visit the <a href="https://console.groq.com/" target="_blank" class="text-accent font-semibold" style="text-decoration: underline;">Groq Console</a> to generate one, then paste it below.
          </p>
          
          <form id="user-add-key-form" class="flex-col gap-6">
            <div class="form-group">
              <label for="user-new-api-key" class="form-label">Groq API Key</label>
              <input type="password" id="user-new-api-key" class="form-control" placeholder="gsk_..." required autocomplete="off" />
            </div>
            
            <button type="submit" id="user-submit-key-btn" class="btn btn-primary" style="margin-top: 0.5rem; width: 100%;">
              Contribute Key
            </button>
          </form>
        </div>

        <div class="card" style="border-top: 3px solid var(--purple);">
          <div class="card-title mb-1" style="font-size:0.95rem;display:flex;align-items:center;gap:.5rem">
            <span>ℹ️ How to get your API key:</span>
          </div>
          <ol style="margin-left:1.2rem;font-size:0.8rem;color:var(--text-secondary);line-height:1.6;display:flex;flex-direction:column;gap:.25rem">
            <li>Visit the <a href="https://console.groq.com/" target="_blank" class="text-accent font-semibold" style="text-decoration:underline">Groq Console</a> and log in or sign up.</li>
            <li>Go to <strong>API Keys</strong> in the sidebar.</li>
            <li>Click <strong>Create API Key</strong>, name it (e.g. <code>MoonStomper Bot</code>), and copy it.</li>
          </ol>
          <hr class="divider" style="margin:.75rem 0; opacity: 0.4;" />
          <div class="card-title mb-1" style="font-size:0.9rem;display:flex;align-items:center;gap:.5rem;color:var(--yellow)">
            <span>⚠️ Crucial: Enable All Models</span>
          </div>
          <p class="text-secondary" style="font-size:0.8rem;line-height:1.4;margin-bottom:.5rem">
            By default, Groq restricts new API keys from using certain models. Follow these steps so MoonStomper can run correctly:
          </p>
          <ol style="margin-left:1.2rem;font-size:0.8rem;color:var(--text-secondary);line-height:1.6;display:flex;flex-direction:column;gap:.25rem">
            <li>Click the <strong>Settings (⚙️ Gear)</strong> icon in the top-right corner of the Groq Console.</li>
            <li>Click on the <strong>Limits</strong> tab located specifically under the <strong>PROJECT</strong> section in the sidebar.</li>
            <li>Scroll down to the <strong>Allowed Models</strong> section and click <strong>Edit</strong>.</li>
            <li>Check and enable <strong>all available models</strong> (especially <code>llama-3.1-8b-instant</code> and <code>llama-3.3-70b-versatile</code>), then click <strong>Save</strong>!</li>
          </ol>
        </div>
      </div>

      <!-- Right Column: My Keys List -->
      <div style="flex: 2 2 400px; min-width: 300px;">
        <div class="card">
          <div class="card-title mb-2">My Contributed Keys (${keys.length})</div>
          
          ${keys.length === 0 ? `
            <div class="empty-state">
              <div class="empty-icon">🔑</div>
              <div class="empty-title">No API Keys Contributed</div>
              <div class="empty-sub">Enter a key on the left to activate your custom model selection.</div>
            </div>
          ` : `
            <div style="display: flex; flex-direction: column; gap: 1rem;">
              ${keys.map(k => `
                <div class="card-item" style="background: var(--bg-overlay); border: 1px solid var(--border); border-radius: var(--radius); padding: 1rem; display: flex; flex-direction: column; gap: 0.5rem; position: relative;">
                  <div class="flex justify-between items-center">
                    <div>
                      <span class="font-bold text-primary" style="font-size: 0.95rem;">${k.provider}</span>
                      <span class="text-muted" style="font-size: 0.75rem; margin-left: 0.5rem;">ID: ${k.key_id}</span>
                    </div>
                    <div style="display: flex; gap: 0.5rem; align-items: center;">
                      ${badge(k.status, k.status === 'ACTIVE' || k.status === 'active' ? 'green' : 'red')}
                    </div>
                  </div>
                  
                  <div class="grid" style="grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-top: 0.25rem;">
                    <div>
                      <div class="text-muted" style="font-size: 0.75rem;">Requests Helped</div>
                      <div class="font-bold text-secondary" style="font-size: 0.9rem;">
                        ${k.key_id === 'DEFAULT' ? 'System default pool' : fmt(k.requests_helped)}
                      </div>
                    </div>
                    <div>
                      <div class="text-muted" style="font-size: 0.75rem;">Tokens Contributed</div>
                      <div class="font-bold text-secondary" style="font-size: 0.9rem;">
                        ${k.key_id === 'DEFAULT' ? 'N/A' : fmt(k.tokens_contributed)}
                      </div>
                    </div>
                  </div>
                  
                  <div class="text-muted" style="font-size: 0.75rem; margin-top: 0.5rem; display: flex; justify-content: space-between; align-items: center;">
                    <span>Added ${ago(k.added_at)}</span>
                    
                    ${k.key_id === 'DEFAULT' ? `
                      <span class="text-accent" style="font-size: 0.75rem; font-style: italic;">Managed by Server Env</span>
                    ` : `
                      <div style="display: flex; gap: 0.5rem;">
                        <button class="btn btn-sm ${k.status === 'ACTIVE' || k.status === 'active' ? 'btn-secondary' : 'btn-success'}" onclick="toggleUserKey('${k.key_id}', '${k.status === 'ACTIVE' || k.status === 'active' ? 'DISABLED' : 'ACTIVE'}')">
                          ${k.status === 'ACTIVE' || k.status === 'active' ? 'Disable' : 'Enable'}
                        </button>
                        <button class="btn btn-sm btn-danger" onclick="deleteUserKey('${k.key_id}')">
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

  // Bind submit event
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
          toast('API Key contributed successfully!', 'success');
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

window.toggleUserKey = async function(keyId, newStatus) {
  if (!(await showConfirmDialog(`Are you sure you want to ${newStatus === 'ACTIVE' ? 'enable' : 'disable'} this key?`))) return;
  const res = await api('/api/user/keys/toggle', {
    method: 'POST',
    body: JSON.stringify({ keyId, status: newStatus })
  });
  if (res && res.success) {
    toast(`Key ${newStatus === 'ACTIVE' ? 'enabled' : 'disabled'} successfully.`, 'success');
    renderUserKeys();
  } else {
    toast(res.error || 'Failed to update key status.', 'error');
  }
};

window.deleteUserKey = async function(keyId) {
  if (!(await showConfirmDialog('Are you sure you want to permanently delete this key? This action cannot be undone.'))) return;
  const res = await api(`/api/user/keys/${keyId}`, {
    method: 'DELETE'
  });
  if (res && res.success) {
    toast('Key deleted permanently.', 'success');
    renderUserKeys();
  } else {
    toast(res.error || 'Failed to delete key.', 'error');
  }
};

// ── ── ── ── SERVER ADMIN TIER ── ── ── ── ── ── ── ── ── ── ── ── ── ── ──

export { renderUserKeys };
