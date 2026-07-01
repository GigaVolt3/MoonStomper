import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, syncHUD } from '../core.js';
import { navigate, escHtml } from '../app.js';

async function renderUserMemory() {
  setLoading();
  // Sync global player HUD
  syncHUD();
  const data = await api('/api/user/memory');
  if (!data) return;

  const mems = data.memories || [];
  $('page-content').innerHTML = `
    <div class="section-header mb-4">
      <div><div class="section-title"><i data-lucide="brain" style="vertical-align:middle;margin-right:8px"></i> AI Memories About You</div>
      <div class="section-sub">Facts the AI has learned about you from conversations</div></div>
    </div>

    ${mems.length === 0 ? `<div class="card"><div class="empty-state"><i data-lucide="brain" class="empty-icon" style="width:48px;height:48px;color:var(--text-muted);margin-bottom:1rem"></i><div class="empty-title">No Memories Yet</div><div class="empty-sub">Chat with MoonStomper in Discord and it will start remembering facts about you.</div></div></div>` : `
    <div class="card">
      <div class="db-table-list">
        ${mems.map((m, i) => {
          const obj = typeof m === 'object' ? m : { text: m, importance: 5 };
          const imp = obj.importance || 5;
          const typeColors = { identity: 'yellow', preference: 'blue', skill: 'purple', temporary: 'gray' };
          return `
          <div style="padding:.875rem 0;border-bottom:1px solid var(--border);display:flex;align-items:flex-start;gap:.875rem">
            <div style="flex-shrink:0;width:28px;height:28px;border-radius:50%;background:var(--bg-overlay);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.8rem;color:var(--accent)">${i+1}</div>
            <div style="flex:1">
              <div style="font-size:.9rem;margin-bottom:.3rem">${escHtml(obj.text || String(m))}</div>
              <div style="display:flex;gap:.5rem;flex-wrap:wrap">
                ${obj.type ? badge(obj.type, typeColors[obj.type] || 'gray') : ''}
                ${badge(`Importance: ${imp}/10`, imp >= 8 ? 'yellow' : imp >= 5 ? 'blue' : 'gray')}
                ${obj.confidence !== undefined ? badge(`${(obj.confidence*100).toFixed(0)}% confidence`, 'green') : ''}
                ${obj.usage_count ? badge(`Used ${obj.usage_count}×`, 'purple') : ''}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>
      <div class="text-muted mt-2" style="font-size:.78rem;text-align:center">Last updated: ${ago(data.updatedAt)}</div>
    </div>
        `}
  `;
  if (window.lucide) lucide.createIcons();
}

export { renderUserMemory };
