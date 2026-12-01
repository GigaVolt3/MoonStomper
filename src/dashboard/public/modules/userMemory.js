import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons } from '../core.js';
import { navigate, escHtml } from '../app.js';

async function renderUserMemory() {
  setLoading();
  const data = await api('/api/user/memory');
  if (!data) return;

  const mems = data.memories || [];
  $('page-content').innerHTML = `
    <div class="page-header mb-4">
      <div><div class="page-header-title"><i data-lucide="brain" style="vertical-align:middle;margin-right:8px"></i> AI Memories</div>
      <p class="page-header-sub">Facts the AI has learned about you from conversations</p></div>
    </div>

    ${mems.length === 0 ? `<div class="card"><div class="empty-state"><i data-lucide="brain" class="empty-icon" style="width:48px;height:48px;color:var(--text-muted);margin-bottom:1rem"></i><div class="empty-title">No Memories Yet</div><div class="empty-sub">Chat with MoonStomper in Discord and it will start remembering facts about you.</div></div></div>` : `
    <div class="card">
      <div class="db-table-list">
        ${mems.map((m, i) => {
          const obj = typeof m === 'object' ? m : { text: m, importance: 5 };
          const imp = obj.importance || 5;
          const typeColors = { identity: 'yellow', preference: 'blue', skill: 'purple', temporary: 'gray' };
          return `
          <div class="memory-row">
            <div class="memory-index">${i+1}</div>
            <div class="memory-body">
              <div class="memory-text">${escHtml(obj.text || String(m))}</div>
              <div style="display:flex;gap:.5rem;flex-wrap:wrap">
                ${obj.type ? badge(escHtml(obj.type), typeColors[obj.type] || 'gray') : ''}
                ${badge(`Importance: ${imp}/10`, imp >= 8 ? 'yellow' : imp >= 5 ? 'blue' : 'gray')}
                ${obj.confidence !== undefined ? badge(`${(obj.confidence*100).toFixed(0)}% confidence`, 'green') : ''}
                ${obj.usage_count ? badge(`Used ${obj.usage_count}×`, 'purple') : ''}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>
      <div class="text-muted mt-2 text-xs" style="text-align:center">Last updated: ${ago(data.updatedAt)}</div>
    </div>
        `}
  `;
  initIcons();
}

export { renderUserMemory };
