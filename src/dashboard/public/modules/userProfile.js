import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, syncHUD, initIcons } from '../core.js';
import { navigate, escHtml } from '../app.js';

async function renderUserProfile() {
  setLoading();
  // Sync global player HUD
  syncHUD();
  const data = await api('/api/user/profile');
  if (!data) return;
  
  const meta = await api('/api/bot/metadata');
  const wList = ['None', ...(meta?.weapons || [])];
  const iList = ['None', ...(meta?.inner_ways || [])];
  window.NameplateUsers = meta?.users || [];
  
  const renderOpts = (list, selected) => list.map(o => `<option value="${escHtml(o)}" ${o === selected ? 'selected' : ''}>${escHtml(o)}</option>`).join('');
  const tiers = ['T0','T1','T2','T3','T4','T5','T6'];

  const u = State.user;
  const prof = data.profile || {};
  const vac = prof.vacation || {};
  const leave = prof.leave_status || {};

  // Enforce IGN setup (skip for test/demo users — show read-only view instead)
  if (!prof.game_username || prof.game_username.trim() === '') {
    if (State.user.isTestUser) {
      $('page-content').innerHTML = `
        <div class="wuxia-card">
          <div class="wuxia-card-inner" style="text-align:center;padding:3rem 2rem">
            <div style="font-size:3rem;margin-bottom:1rem">🧪</div>
            <h2 style="margin-bottom:0.5rem">Demo Mode</h2>
            <p style="color:var(--text-secondary);margin-bottom:1.5rem;line-height:1.6">
              You are viewing the dashboard in demo mode.<br>
              Sign in with Discord to set up your Nameplate and access all features.
            </p>
            <div style="display:flex;gap:1rem;justify-content:center;flex-wrap:wrap">
              <a href="/auth/login" class="login-btn" style="display:inline-flex;width:auto;padding:0.75rem 1.5rem">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057.101 18.08.113 18.1.132 18.117a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/></svg>
                Login with Discord
              </a>
              <a href="/auth/logout" class="btn btn-secondary" style="display:inline-flex;padding:0.75rem 1.5rem">Exit Demo</a>
            </div>
          </div>
        </div>
      `;
    } else {
      showModal(
        'Set your IGN first',
        `
          <p style="margin-bottom: 1rem; color: #a1a1aa;">You must have an In-Game Name before you can access your Nameplate.</p>
          <div style="display: flex; flex-direction: column; gap: 0.5rem;">
            <button id="btn-use-discord-name" class="btn btn-primary">Use Discord Username (${escHtml(u.username)})</button>
            <div style="text-align: center; color: #71717a; margin: 0.5rem 0;">OR</div>
            <input type="text" id="custom-ign-input" class="form-input" placeholder="Enter Custom IGN..." maxlength="30" />
          </div>
        `,
        async () => {
          const customIgn = document.getElementById('custom-ign-input').value.trim();
          const ign = customIgn || u.username;
          if (!ign) {
            toast('IGN cannot be empty', 'error');
            return false; // prevent closing
          }
          try {
            const res = await api('/api/user/profile/update', {
              method: 'POST',
              body: JSON.stringify({ game_username: ign })
            });
            if (res && res.success) {
              if (State.user) State.user.game_username = ign;
              toast('IGN set successfully!', 'success');
              renderUserProfile();
              return true;
            } else {
              toast(res?.error || 'Failed to set IGN.', 'error');
              return false;
            }
          } catch (e) {
            toast('Error setting IGN', 'error');
            return false;
          }
        },
        () => { navigate('user-chat'); },
        'Save Custom IGN',
        'Cancel'
      );
      
      // Add custom handler for the "Use Discord Name" button
      setTimeout(() => {
        const btn = document.getElementById('btn-use-discord-name');
        if (btn) {
          btn.addEventListener('click', async () => {
            try {
              const res = await api('/api/user/profile/update', {
                method: 'POST',
                body: JSON.stringify({ game_username: u.username })
              });
              if (res && res.success) {
                if (State.user) State.user.game_username = u.username;
                toast('IGN set to Discord Name!', 'success');
                closeModal();
                renderUserProfile();
              } else {
                toast(res?.error || 'Failed to set IGN.', 'error');
              }
            } catch (e) {
              toast('Error setting IGN', 'error');
            }
          });
        }
      }, 100);
    }

    return; // Block rendering until IGN is set
  }

  // Resolve partners and disciples names
  const idsToResolve = [...(prof.partners || []), ...(prof.disciples || [])];
  await resolveUserNames(idsToResolve);

  // Calculate highest inner way tier
  let highestTier = 0;
  if (prof.inner_ways) {
    for (const slotKey of ['slot_1', 'slot_2', 'slot_3', 'slot_4']) {
      const slot = prof.inner_ways[slotKey];
      if (slot && slot.tier) {
        const match = slot.tier.match(/(\d+)/);
        if (match) {
          const val = parseInt(match[1]);
          if (val > highestTier) highestTier = val;
        }
      }
    }
  }

  const realms = [
    'Mortal Wanderer',
    'Qi Condensation',
    'Foundation Establishment',
    'Core Formation',
    'Nascent Soul',
    'Soul Transformation',
    'Ascended Immortal'
  ];
  const realmName = realms[Math.min(highestTier, 6)];

  $('page-content').innerHTML = `
    <!-- Wuxia Nameplate Card Frame -->
    <div class="wuxia-card tier-glow-${highestTier}">
      <div class="wuxia-card-inner">
        <!-- Card Corner Ornaments -->
        <div class="ornament top-left"></div>
        <div class="ornament top-right"></div>
        <div class="ornament bottom-left"></div>
        <div class="ornament bottom-right"></div>

        <!-- Nameplate Header -->
        <div class="wuxia-header">
          <div class="wuxia-profile-meta">
            <img src="${u.avatar}" class="wuxia-avatar tier-border-${highestTier}" alt="Avatar" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'" />
            <div>
              <div class="wuxia-player-title">WANDERER REGISTER</div>
              <div class="wuxia-username">@${u.username}</div>
              <div class="wuxia-ign-row">
                <span class="wuxia-ign">${escHtml(prof.game_username) || 'Unregistered IGN'}</span>
                <button id="open-edit-profile-btn" class="wuxia-edit-icon" title="Edit IGN and Bio"><i data-lucide="edit-2" style="width:14px;height:14px"></i></button>
              </div>
            </div>
          </div>
          <div class="wuxia-sect-meta">
            <div class="wuxia-sect-title">${prof.sect && prof.sect !== 'None' ? escHtml(prof.sect) : 'Sectless Wanderer'}</div>
            <div class="wuxia-realm-badge tier-bg-${highestTier}">${realmName} (Tier ${highestTier})</div>
            <div class="wuxia-status-badges">
              ${vac.on_vacation ? '<span class="wuxia-badge vacation">🏖️ Vacation</span>' : ''}
              ${leave.on_leave ? '<span class="wuxia-badge leave">📋 Leave</span>' : ''}
            </div>
          </div>
        </div>

        <hr class="wuxia-divider" />

        <!-- Card Body -->
        <div class="wuxia-grid-2">
          <!-- Biography / Quote -->
          <div class="wuxia-section">
            <div class="wuxia-section-title"><i data-lucide="book-open" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Biography & Creed</div>
            <div class="wuxia-bio-box">
              <span class="quote-mark open">“</span>
              <p class="wuxia-bio-text">${escHtml(prof.bio) || 'This wanderer has not written a creed yet.'}</p>
              <span class="quote-mark close">”</span>
            </div>
          </div>

          <!-- Loadout / Weapons -->
          <div class="wuxia-section">
            <div class="wuxia-section-title"><i data-lucide="swords" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Equipped Martial Loadout</div>
            <div class="wuxia-loadout-box">
              <div class="wuxia-weapon">
                <span class="weapon-icon"><i data-lucide="sword" style="width:20px;height:20px"></i></span>
                <div>
                  <div class="weapon-label">Primary weapon</div>
                  <div class="weapon-name">${prof.loadout?.primary || 'Fists / Bare-handed'}</div>
                </div>
              </div>
              <div class="wuxia-weapon">
                <span class="weapon-icon"><i data-lucide="shield" style="width:20px;height:20px"></i></span>
                <div>
                  <div class="weapon-label">Secondary weapon</div>
                  <div class="weapon-name">${prof.loadout?.secondary || 'None'}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Slotted Inner Ways -->
        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="sparkles" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Active Inner Ways (Internal Arts)</div>
          <div class="wuxia-slots-grid">
            ${['slot_1', 'slot_2', 'slot_3', 'slot_4'].map((slotKey, i) => {
              const slot = prof.inner_ways ? prof.inner_ways[slotKey] : null;
              const slotName = ['① Primary Art', '② Secondary Art', '③ Auxiliary Art', '④ Cultivation Art'][i];
              if (slot && slot.name && slot.name !== 'None') {
                return `
                  <div class="wuxia-slot-card active">
                    <div class="slot-number">${slotName}</div>
                    <div class="slot-art-name">${slot.name}</div>
                    <div class="slot-art-tier">${slot.tier || 'T0'}</div>
                  </div>
                `;
              } else {
                return `
                  <div class="wuxia-slot-card empty">
                    <div class="slot-number">${slotName}</div>
                    <div class="slot-art-name">Empty Slot</div>
                    <div class="slot-art-tier">—</div>
                  </div>
                `;
              }
            }).join('')}
          </div>
        </div>

        <!-- Relationships -->
        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="users" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Sect Affiliations & Ties</div>
          <div class="wuxia-grid-2">
            <div class="relationship-box">
              <div class="rel-title">Daoist Partners (${(prof.partners || []).length})</div>
              <div class="rel-list">
                ${(prof.partners || []).length === 0 ? '<span class="rel-empty">No partners bound</span>' :
                  prof.partners.map(id => `<span class="rel-tag partner">👤 <span class="font-mono">${UserNamesCache[id] || id}</span></span>`).join('')}
              </div>
            </div>
            <div class="relationship-box">
              <div class="rel-title">Disciples (${(prof.disciples || []).length})</div>
              <div class="rel-list">
                ${(prof.disciples || []).length === 0 ? '<span class="rel-empty">No disciples registered</span>' :
                  prof.disciples.map(id => `<span class="rel-tag disciple">🎓 <span class="font-mono">${UserNamesCache[id] || id}</span></span>`).join('')}
              </div>
            </div>
          </div>
        </div>

        ${vac.on_vacation || leave.on_leave ? `
          <div class="wuxia-section mt-2">
            <div class="wuxia-section-title"><i data-lucide="calendar" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Leave / Vacation Details</div>
            <div class="wuxia-leave-box">
              ${vac.on_vacation ? `
                <div><i data-lucide="palmtree" style="width:14px;height:14px"></i> **Vacation Period**: ${vac.start_date || '—'} to ${vac.end_date || '—'}</div>
                <div><i data-lucide="file-text" style="width:14px;height:14px"></i> **Reason**: <em>${vac.is_private ? '<i data-lucide="lock" style="width:12px;height:12px"></i> Private' : (vac.reason || 'None')}</em></div>
              ` : `
                <div><i data-lucide="clipboard" style="width:14px;height:14px"></i> **Leave Return Date**: ${leave.return_date || '—'}</div>
                <div><i data-lucide="file-text" style="width:14px;height:14px"></i> **Reason**: <em>${leave.reason || 'None'}</em></div>
              `}
            </div>
          </div>
        ` : ''}

      </div>
    </div>

        <div class="wuxia-section mt-2">
          <div class="wuxia-section-title"><i data-lucide="palmtree" style="width:18px;height:18px;vertical-align:middle;margin-right:6px"></i> Vacation & Leave Management</div>
          ${vac.on_vacation ? `
            <div class="wuxia-leave-box" style="margin-bottom:.75rem">
              <div><i data-lucide="calendar" style="width:14px;height:14px"></i> <strong>Currently on Vacation</strong></div>
              <div style="margin-top:.35rem">Ends: ${vac.end_date || '—'} — ${vac.duration_raw || ''}</div>
              <div style="margin-top:.25rem;font-size:.8rem;color:var(--text-muted)">${vac.is_private ? '<i data-lucide="lock" style="width:12px;height:12px"></i> Reason: Private' : ('Reason: ' + (vac.reason || 'None'))}</div>
            </div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
              <button id="end-vacation-btn" class="wuxia-btn primary" style="max-width:230px"><i data-lucide="log-in" style="width:16px;height:16px;margin-right:6px;vertical-align:middle"></i> End Vacation & Return</button>
              <button id="extend-vacation-btn" class="wuxia-btn secondary" style="max-width:230px"><i data-lucide="clock" style="width:16px;height:16px;margin-right:6px;vertical-align:middle"></i> Extend Vacation</button>
            </div>
          ` : leave.on_leave ? `
            <div class="wuxia-leave-box" style="margin-bottom:.75rem">
              <div><i data-lucide="clipboard" style="width:14px;height:14px"></i> <strong>Currently on Leave</strong></div>
              <div style="margin-top:.35rem">Return: ${leave.return_date || '—'}</div>
              <div style="margin-top:.25rem;font-size:.8rem;color:var(--text-muted)">Reason: ${leave.reason || 'None'}</div>
            </div>
          ` : `
            <form id="vacation-form" class="mt-1" style="max-width:460px">
              <div class="wuxia-form-group">
                <label for="vac-duration"><i data-lucide="calendar" style="width:14px;height:14px;vertical-align:middle"></i> Duration</label>
                <select id="vac-duration" class="form-control" required>
                  <option value="">Select duration...</option>
                  <option value="1 day">1 Day</option>
                  <option value="2 days">2 Days</option>
                  <option value="3 days">3 Days</option>
                  <option value="4 days">4 Days</option>
                  <option value="5 days">5 Days</option>
                  <option value="6 days">6 Days</option>
                  <option value="1 week">1 Week</option>
                  <option value="10 days">10 Days</option>
                  <option value="2 weeks">2 Weeks</option>
                  <option value="3 weeks">3 Weeks</option>
                  <option value="4 weeks">4 Weeks</option>
                </select>
              </div>
              <div class="wuxia-form-group">
                <label for="vac-reason"><i data-lucide="file-text" style="width:14px;height:14px;vertical-align:middle"></i> Reason</label>
                <input type="text" id="vac-reason" class="form-control" placeholder="Why are you going on vacation?" />
              </div>
              <div class="wuxia-form-group" style="display:flex;align-items:center;gap:.5rem">
                <input type="checkbox" id="vac-private" />
                <label for="vac-private" style="cursor:pointer;margin:0"><i data-lucide="lock" style="width:14px;height:14px;vertical-align:middle"></i> Keep reason private</label>
              </div>
              <button type="submit" class="wuxia-btn primary mt-1" style="max-width:180px">File Vacation</button>
            </form>
          `}
        </div>

    <!-- Edit Profile Modal Overlay -->
    <div id="edit-profile-modal" class="wuxia-modal hidden">
      <div class="wuxia-modal-card" style="max-width: 600px; max-height: 90vh; overflow-y: auto;">
        <div class="wuxia-modal-header">
          <h3>Edit Wanderer Nameplate</h3>
          <button id="close-edit-modal-btn" class="wuxia-modal-close">&times;</button>
        </div>
        <form id="edit-profile-form">
          <div class="wuxia-grid-2">
            <div class="wuxia-form-group">
              <label for="edit-ign"><i data-lucide="gamepad-2" style="width:14px;height:14px;vertical-align:middle"></i> In-Game Name (IGN)</label>
              <input type="text" id="edit-ign" value="${escHtml(prof.game_username || '')}" placeholder="Enter your in-game name" />
            </div>
            <div class="wuxia-form-group">
              <label for="edit-bio"><i data-lucide="file-text" style="width:14px;height:14px;vertical-align:middle"></i> Biography / Creed</label>
              <textarea id="edit-bio" rows="2" placeholder="Write your cultivator creed...">${escHtml(prof.bio || '')}</textarea>
            </div>
            
            <div class="wuxia-form-group">
              <label for="edit-primary"><i data-lucide="sword" style="width:14px;height:14px;vertical-align:middle"></i> Primary Weapon</label>
              <select id="edit-primary">${renderOpts(wList, prof.loadout?.primary)}</select>
            </div>
            <div class="wuxia-form-group">
              <label for="edit-secondary"><i data-lucide="shield" style="width:14px;height:14px;vertical-align:middle"></i> Secondary Weapon</label>
              <select id="edit-secondary">${renderOpts(wList, prof.loadout?.secondary)}</select>
            </div>

            <div class="wuxia-form-group" style="grid-column: 1 / -1;">
              <label><i data-lucide="sparkles" style="width:14px;height:14px;vertical-align:middle"></i> Inner Ways (Format: Name / Tier)</label>
              <div style="display: grid; grid-template-columns: 1fr; gap: 0.75rem; margin-top: 0.2rem;">
                <div style="display:flex;gap:0.5rem;">
                  <span style="min-width: 50px; align-self: center; font-size: 0.85rem; color: var(--text-muted);">Slot 1</span>
                  <select id="edit-iw1-name" style="flex:1;">${renderOpts(iList, prof.inner_ways?.slot_1?.name)}</select>
                  <select id="edit-iw1-tier" style="width:70px;">${renderOpts(tiers, prof.inner_ways?.slot_1?.tier || 'T0')}</select>
                </div>
                <div style="display:flex;gap:0.5rem;">
                  <span style="min-width: 50px; align-self: center; font-size: 0.85rem; color: var(--text-muted);">Slot 2</span>
                  <select id="edit-iw2-name" style="flex:1;">${renderOpts(iList, prof.inner_ways?.slot_2?.name)}</select>
                  <select id="edit-iw2-tier" style="width:70px;">${renderOpts(tiers, prof.inner_ways?.slot_2?.tier || 'T0')}</select>
                </div>
                <div style="display:flex;gap:0.5rem;">
                  <span style="min-width: 50px; align-self: center; font-size: 0.85rem; color: var(--text-muted);">Slot 3</span>
                  <select id="edit-iw3-name" style="flex:1;">${renderOpts(iList, prof.inner_ways?.slot_3?.name)}</select>
                  <select id="edit-iw3-tier" style="width:70px;">${renderOpts(tiers, prof.inner_ways?.slot_3?.tier || 'T0')}</select>
                </div>
                <div style="display:flex;gap:0.5rem;">
                  <span style="min-width: 50px; align-self: center; font-size: 0.85rem; color: var(--text-muted);">Slot 4</span>
                  <select id="edit-iw4-name" style="flex:1;">${renderOpts(iList, prof.inner_ways?.slot_4?.name)}</select>
                  <select id="edit-iw4-tier" style="width:70px;">${renderOpts(tiers, prof.inner_ways?.slot_4?.tier || 'T0')}</select>
                </div>
              </div>
            </div>

            <div class="wuxia-form-group">
              <label><i data-lucide="users" style="width:14px;height:14px;vertical-align:middle"></i> Partners</label>
              <div id="partners-tag-container" class="tag-input-container">
                <div id="partners-tags" class="tag-list"></div>
                <input type="text" id="edit-partners-search" placeholder="Search a player..." autocomplete="off" />
                <div id="partners-dropdown" class="tag-dropdown hidden"></div>
              </div>
              <input type="hidden" id="edit-partners" value="${(prof.partners || []).join(',')}" />
            </div>
            <div class="wuxia-form-group">
              <label><i data-lucide="graduation-cap" style="width:14px;height:14px;vertical-align:middle"></i> Disciples</label>
              <div id="disciples-tag-container" class="tag-input-container">
                <div id="disciples-tags" class="tag-list"></div>
                <input type="text" id="edit-disciples-search" placeholder="Search a player..." autocomplete="off" />
                <div id="disciples-dropdown" class="tag-dropdown hidden"></div>
              </div>
              <input type="hidden" id="edit-disciples" value="${(prof.disciples || []).join(',')}" />
            </div>
          </div>
          <div class="wuxia-modal-actions mt-3">
            <button type="button" id="cancel-edit-modal-btn" class="wuxia-btn secondary">Cancel</button>
            <button type="submit" class="wuxia-btn primary">Save Nameplate</button>
          </div>
        </form>
      </div>
    </div>
  `;
  initIcons();

  // Bind edit profile modal open
  $('open-edit-profile-btn').addEventListener('click', () => {
    $('edit-profile-modal').classList.remove('hidden');
  });

  // Bind close modal
  const closeModal = () => {
    $('edit-profile-modal').classList.add('hidden');
  };
  $('close-edit-modal-btn').addEventListener('click', closeModal);
  $('cancel-edit-modal-btn').addEventListener('click', closeModal);

  // --- Tag Input Logic ---
  function initTagInput(type) {
    const hiddenInput = $(`edit-${type}`);
    const searchInput = $(`edit-${type}-search`);
    const tagsContainer = $(`${type}-tags`);
    const dropdown = $(`${type}-dropdown`);
    
    let tags = hiddenInput.value.split(',').map(s => s.trim()).filter(Boolean);
    const usersList = window.NameplateUsers || [];

    function renderTags() {
      tagsContainer.innerHTML = '';
      tags.forEach(id => {
        const user = usersList.find(u => u.id === id);
        const name = user ? (user.game_username || user.username) : id;
        const tag = document.createElement('div');
        tag.className = 'tag-item';
        tag.innerHTML = `<span>${escHtml(name)}</span><span class="remove-tag" data-id="${id}">&times;</span>`;
        tagsContainer.appendChild(tag);
      });
      hiddenInput.value = tags.join(',');
    }

    function renderDropdown(query) {
      if (!query) {
        dropdown.classList.add('hidden');
        return;
      }
      const q = query.toLowerCase();
      const matches = usersList.filter(u => 
        !tags.includes(u.id) && 
        ((u.game_username && u.game_username.toLowerCase().includes(q)) || 
         (u.username && u.username.toLowerCase().includes(q)))
      ).slice(0, 10);

      if (matches.length === 0) {
        dropdown.classList.add('hidden');
        return;
      }

      dropdown.innerHTML = matches.map(u => 
        `<div class="tag-dropdown-item" data-id="${u.id}">${escHtml(u.game_username || u.username)} (@${escHtml(u.username)})</div>`
      ).join('');
      dropdown.classList.remove('hidden');
    }

    tagsContainer.addEventListener('click', (e) => {
      if (e.target.classList.contains('remove-tag')) {
        tags = tags.filter(id => id !== e.target.dataset.id);
        renderTags();
      }
    });

    searchInput.addEventListener('input', (e) => renderDropdown(e.target.value.trim()));
    searchInput.addEventListener('focus', (e) => renderDropdown(e.target.value.trim()));
    
    document.addEventListener('click', (e) => {
      if (e.target !== searchInput && !dropdown.contains(e.target)) {
        dropdown.classList.add('hidden');
      }
    });

    dropdown.addEventListener('click', (e) => {
      const item = e.target.closest('.tag-dropdown-item');
      if (item) {
        tags.push(item.dataset.id);
        renderTags();
        searchInput.value = '';
        dropdown.classList.add('hidden');
      }
    });

    renderTags();
  }

  initTagInput('partners');
  initTagInput('disciples');

  // Bind form submit
  $('edit-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const game_username = $('edit-ign').value.trim();
    const bio = $('edit-bio').value.trim();
    
    const loadout = {
      primary: $('edit-primary').value.trim() || 'None',
      secondary: $('edit-secondary').value.trim() || 'None'
    };
    
    const inner_ways = {
      slot_1: { name: $('edit-iw1-name').value.trim() || 'None', tier: $('edit-iw1-tier').value.trim() || 'T0' },
      slot_2: { name: $('edit-iw2-name').value.trim() || 'None', tier: $('edit-iw2-tier').value.trim() || 'T0' },
      slot_3: { name: $('edit-iw3-name').value.trim() || 'None', tier: $('edit-iw3-tier').value.trim() || 'T0' },
      slot_4: { name: $('edit-iw4-name').value.trim() || 'None', tier: $('edit-iw4-tier').value.trim() || 'T0' }
    };
    
    const partnersStr = $('edit-partners').value.trim();
    const disciplesStr = $('edit-disciples').value.trim();
    
    const partners = partnersStr ? partnersStr.split(',').map(s => s.trim()) : [];
    const disciples = disciplesStr ? disciplesStr.split(',').map(s => s.trim()) : [];

    const res = await api('/api/user/profile/update', {
      method: 'POST',
      body: JSON.stringify({ game_username, bio, loadout, inner_ways, partners, disciples })
    });

    if (res && res.success) {
      if (State.user) State.user.game_username = game_username;
      toast('Wanderer nameplate updated successfully!', 'success');
      closeModal();
      renderUserProfile(); // reload
    }
  });

  // Vacation end button
  const endVacBtn = $('end-vacation-btn');
  if (endVacBtn) {
    endVacBtn.addEventListener('click', async () => {
      if (!(await showConfirmDialog('End your vacation now?'))) return;
      // Disable while in flight so a double-click cannot fire two end requests.
      endVacBtn.disabled = true;
      const originalLabel = endVacBtn.textContent;
      endVacBtn.textContent = 'Ending...';
      try {
        const res = await api('/api/user/vacation/end', { method: 'POST' });
        // The DB write is what decides success. The Discord profile mirror is
        // queued and may still be in flight — that is not a failure (§17).
        if (res && res.success) { toast(res.message || 'Vacation ended!', 'success'); }
        renderUserProfile();
      } finally {
        endVacBtn.disabled = false;
        endVacBtn.textContent = originalLabel;
      }
    });
  }

  // Vacation extend button
  const extendVacBtn = $('extend-vacation-btn');
  if (extendVacBtn) {
    extendVacBtn.addEventListener('click', () => {
      showModal(
        'Extend Vacation',
        `
          <p style="margin-bottom: 1rem; color: #a1a1aa;">How much longer do you need?</p>
          <input type="text" id="extend-duration-input" class="form-input" placeholder="e.g., 2d, 1w" />
        `,
        async () => {
          const duration = document.getElementById('extend-duration-input').value.trim();
          if (!duration) {
            toast('Please specify a duration', 'error');
            return false;
          }
          const res = await api('/api/user/vacation/extend', {
            method: 'POST',
            body: JSON.stringify({ duration })
          });
          if (res && res.success) {
            toast('Vacation extended!', 'success');
            renderUserProfile();
            return true;
          } else {
            toast(res?.error || 'Failed to extend vacation', 'error');
            return false;
          }
        },
        null,
        'Extend'
      );
    });
  }

  // Vacation file form
  const vacForm = $('vacation-form');
  if (vacForm) {
    vacForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const duration = $('vac-duration').value;
      const reason = ($('vac-reason').value || '').trim();
      const isPrivate = $('vac-private').checked;
      if (!duration) { toast('Please select a duration', 'warning'); return; }
      const res = await api('/api/user/vacation/start', {
        method: 'POST',
        body: JSON.stringify({ duration, reason, isPrivate })
      });
      if (res && res.success) { toast(res.message || 'Vacation filed!', 'success'); }
      renderUserProfile();
    });
  }
}

export { renderUserProfile };
