(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var guildId = new URLSearchParams(location.search).get('guild')
    || localStorage.getItem('gr_guild_id') || '';
  var nameplate = { ign: null, uid: null };
  var isAdmin = false;
  var myClaims = [];
  var myWeekly = null;

  // Client-side mirror of server criteria evaluation, used only to list
  // rewards this user qualifies for. Server re-checks on claim.
  function evaluateLocal(criteria, row) {
    if (!criteria || !criteria.conditions || !row) return false;
    function val(field) {
      if (row[field] !== undefined && row[field] !== null) return row[field];
      if (row.card && row.card[field] !== undefined) return row.card[field];
      return null;
    }
    function passOne(c) {
      var actual = val(c.field);
      if (actual === null || actual === undefined) return false;
      if (c.op === 'in') return Array.isArray(c.value) && c.value.map(String).indexOf(String(actual)) >= 0;
      if (c.op === '=') return String(actual) === String(c.value);
      var a = Number(actual);
      var e = Number(c.value);
      if (!Number.isFinite(a) || !Number.isFinite(e)) return false;
      if (c.op === '>=') return a >= e;
      if (c.op === '<=') return a <= e;
      if (c.op === '>') return a > e;
      if (c.op === '<') return a < e;
      return false;
    }
    return criteria.logic === 'OR'
      ? criteria.conditions.some(passOne)
      : criteria.conditions.every(passOne);
  }

  function toast(msg, ok) {
    var t = $('toast');
    t.hidden = false;
    t.textContent = msg;
    t.style.color = ok ? 'var(--success)' : 'var(--danger)';
    setTimeout(function () { t.hidden = true; }, 4500);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function api(path, opts) {
    opts = opts || {};
    opts.credentials = 'same-origin';
    if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
      opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      opts.body = JSON.stringify(opts.body);
    }
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
        if (!res.ok) throw new Error((data && data.error) || 'Something went wrong. Please try again.');
        return data;
      });
    });
  }
  function base() { return '/api/guilds/' + encodeURIComponent(guildId); }
  function friendlyField(f) {
    return String(f || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function criteriaText(c) {
    if (!c || !c.conditions) return '';
    return c.conditions.map(function (x) {
      return friendlyField(x.field) + ' ' + x.op + ' ' + (Array.isArray(x.value) ? x.value.join(', ') : x.value);
    }).join(c.logic === 'OR' ? ' or ' : ' and ');
  }
  function claimForItem(itemId) {
    for (var i = 0; i < myClaims.length; i++) if (myClaims[i].reward_item_id === itemId) return myClaims[i];
    return null;
  }

  function show(el, visible) { if (el) el.hidden = !visible; }

  var userGuilds = [];
  var membershipStatus = 'none';
  var membershipImplicit = false;
  var guildPickerOpen = false;

  function refreshGates() {
    var hasGuild = Boolean(guildId) && !guildPickerOpen;
    if (!hasGuild) {
      show($('profileCard'), false);
      show($('membershipCard'), false);
      show($('step1'), false);
      show($('step2'), false);
      show($('rankingBox'), false);
      return false;
    }
    if (!nameplate.ign) {
      show($('profileCard'), true);
      show($('membershipCard'), true);
      $('membershipText').textContent = 'Set up your profile first, then request guild membership.';
      $('membershipBtn').disabled = true;
      show($('step1'), false);
      show($('step2'), false);
      show($('rankingBox'), false);
      return false;
    }
    show($('profileCard'), false);
    var approved = membershipImplicit || membershipStatus === 'approved';
    show($('membershipCard'), !approved);
    if (!approved) {
      var btn = $('membershipBtn');
      if (membershipStatus === 'pending') {
        $('membershipText').textContent = 'Waiting for a guild leader to approve you as a guild member (' + nameplate.ign + ').';
        btn.hidden = true;
      } else if (membershipStatus === 'rejected') {
        $('membershipText').textContent = 'Your guild membership request was not approved. You can request again.';
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Request again';
      } else {
        $('membershipText').textContent = 'A guild leader needs to accept you as a guild member before you can submit or reserve rewards.';
        btn.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Request to join this guild';
      }
    }
    show($('step1'), approved);
    show($('step2'), approved);
    show($('rankingBox'), approved);
    return approved;
  }

  function applyNameplate(p) {
    nameplate = p || { ign: null, uid: null };
    var bar = $('identityBar');
    if (nameplate.ign) {
      bar.innerHTML = 'Playing as <b>' + esc(nameplate.ign) + '</b>' +
        (nameplate.uid ? ' · UID ' + esc(nameplate.uid) : '') +
        ' <span class="small">(from your profile)</span>';
    } else {
      bar.textContent = guildId
        ? 'Set up your profile once, then uploads are automatic.'
        : 'Choose your guild first.';
    }
    if (refreshGates()) loadAll();
  }

  async function loadMembership() {
    if (!guildId) { membershipStatus = 'none'; membershipImplicit = false; return; }
    try {
      var d = await api(base() + '/activity/membership');
      membershipStatus = d.membership?.status || 'none';
      membershipImplicit = Boolean(d.membership?.implicit);
    } catch {
      membershipStatus = 'none';
      membershipImplicit = false;
    }
  }

  function guildName(id) {
    var g = userGuilds.find(function (x) { return x.id === String(id); });
    return g ? g.name : ('•••' + String(id).slice(-4));
  }

  function showGuildChip() {
    $('guildCard').hidden = false;
    $('guildChip').hidden = false;
    $('guildPicker').hidden = true;
    $('guildChipText').textContent = 'Guild: ' + guildName(guildId);
  }

  function renderGuildPickerList() {
    var list = $('guildList');
    list.innerHTML = '';
    if (!userGuilds.length) {
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'We could not list your guilds automatically. Paste your Guild ID below.';
      list.appendChild(p);
      return;
    }
    function heading(text) {
      var h = document.createElement('p');
      h.className = 'hint';
      h.style.fontWeight = '700';
      h.style.margin = '14px 0 8px';
      h.textContent = text;
      list.appendChild(h);
    }
    function addGuildButton(g, suffix, primary) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = primary ? 'primary big' : 'big';
      b.style.marginBottom = '10px';
      b.textContent = g.name + suffix;
      b.addEventListener('click', function () { selectMainGuild(g.id); });
      list.appendChild(b);
    }
    // Joined a Discord server is NOT the same as accepted as a guild member.
    var approvedGuilds = userGuilds.filter(function (g) { return g.approved; });
    var joinedNotAccepted = userGuilds.filter(function (g) { return !g.approved && g.joined; });
    var notJoined = userGuilds.filter(function (g) { return !g.approved && !g.joined; });
    if (approvedGuilds.length) {
      heading('Accepted guilds');
      approvedGuilds.forEach(function (g) { addGuildButton(g, g.acceptedViaLeader ? ' (you lead this guild)' : '', true); });
    }
    if (joinedNotAccepted.length) {
      heading('Joined guilds — not accepted yet');
      joinedNotAccepted.forEach(function (g) { addGuildButton(g, ' — needs leader approval', false); });
    }
    if (notJoined.length) {
      heading('More guilds');
      notJoined.forEach(function (g) { addGuildButton(g, ' — not joined', false); });
    }
  }

  function showGuildPicker() {
    guildPickerOpen = true;
    $('guildCard').hidden = false;
    $('guildChip').hidden = true;
    $('guildPicker').hidden = false;
    renderGuildPickerList();
    refreshGates();
  }

  async function selectMainGuild(id) {
    guildId = String(id);
    localStorage.setItem('gr_guild_id', guildId);
    localStorage.setItem('moonstomper_guild', guildId);
    try { await api('/api/guild-rewards/main-guild', { method: 'POST', body: { guildId: guildId } }); } catch {}
    guildPickerOpen = false;
    showGuildChip();
    await loadMembership();
    applyNameplate(nameplate);
  }

  function renderReport(report, rows) {
    var box = $('reportBox');
    box.hidden = false;
    var v = report.verification || {};
    var kind = report.status === 'awaiting_confirm' || report.status === 'accepted' ? 'okbox' : report.status === 'rejected' ? 'badbox' : 'warnbox';
    var title = report.status === 'awaiting_confirm' ? 'Screenshot received. Please confirm.'
      : report.status === 'rejected' ? 'This screenshot could not be used.'
      : report.status === 'flagged' ? 'Screenshot received, needs a quick check.'
      : 'Screenshot confirmed.';
    var mine = null;
    var ignLower = (nameplate.ign || '').toLowerCase();
    (rows || []).forEach(function (r) {
      if (r.matched_name && ignLower && r.matched_name.toLowerCase() === ignLower) mine = r;
      else if (r.name_raw && ignLower && r.name_raw.toLowerCase() === ignLower) mine = r;
    });
    var html = '<div class="result ' + kind + '"><div class="big">' +
      (kind === 'okbox' ? '&#10003; ' : kind === 'badbox' ? '&#10007; ' : '&#9888; ') + esc(title) + '</div>';
    html += '<p>Identity check: <b>' + esc(v.status || 'unknown') + '</b>' +
      (v.extracted_uid ? ' · UID ' + esc(v.extracted_uid) : '') + '</p>';
    if (mine) {
      var pts = mine.last_week_activity != null ? mine.last_week_activity : mine.weekly_activity_table;
      html += '<p>We found you: <b>' + esc(mine.name_raw) + '</b> — ' + esc(pts) + ' activity points' +
        (mine.position ? ' · ' + esc(mine.position) : '') + '</p>';
    }
    if (report.status === 'awaiting_confirm' || report.status === 'flagged') {
      html += '<button id="confirmReportBtn" class="primary big" type="button">Yes, this is correct</button>';
    }
    html += '<p class="small">Report ' + esc(report.id) + '</p></div>';
    box.innerHTML = html;
    var btn = $('confirmReportBtn');
    if (btn) btn.addEventListener('click', function () {
      api(base() + '/activity/reports/' + encodeURIComponent(report.id) + '/confirm', { method: 'POST', body: {} })
        .then(function () { toast('Done. Your screenshot is saved for this week.', true); loadAll(); })
        .catch(function (e) { toast(e.message); });
    });
  }

  function pollReport(reportId) {
    var tries = 0;
    (function tick() {
      api(base() + '/activity/reports/' + encodeURIComponent(reportId))
        .then(function (data) {
          renderReport(data.report, data.rows);
          if (['queued', 'processing'].includes(data.report.status) && tries < 40) {
            tries++;
            setTimeout(tick, 3000);
          } else {
            loadMyStatus();
          }
        })
        .catch(function (e) { $('reportBox').hidden = false; $('reportBox').textContent = e.message; });
    })();
  }

  function loadOverview() {
    return api(base() + '/activity/overview').then(function (data) {
      var box = $('overview');
      if (!data.rows.length) { box.innerHTML = '<p class="hint">Ranking appears after Sunday 18:00 UTC lock.</p>'; return; }
      var html = '<table><tr><th>#</th><th>Player</th><th>Points</th></tr>';
      data.rows.slice(0, 20).forEach(function (r) {
        html += '<tr><td>' + esc(r.activity_rank || '') + '</td><td>' + esc(r.ign_registered) + '</td><td>' +
          esc(r.last_week_activity != null ? r.last_week_activity : r.weekly_activity_table) + '</td></tr>';
      });
      box.innerHTML = html + '</table>';
    });
  }

  function loadMyStatus() {
    return api(base() + '/activity/my-status').then(function (data) {
      // Do NOT call applyNameplate here: it triggers loadAll(), which calls
      // loadMyStatus() again - an infinite request loop. Init already
      // applied the nameplate; just keep the local copy current.
      if (data.nameplate) nameplate = data.nameplate;
      myClaims = data.claims || [];
      myWeekly = data.weekly || null;
      var box = $('myStatus');
      if (data.weekly) {
        var pts = data.weekly.last_week_activity != null ? data.weekly.last_week_activity : data.weekly.weekly_activity_table;
        box.innerHTML = '<p class="mine">Your points this week: <b>' + esc(pts) + '</b></p>';
      } else {
        box.innerHTML = '<p class="hint">Your points will show here after this week is locked (Sunday 18:00 UTC).</p>';
      }
      renderCampaigns(cachedCampaignData);
    });
  }

  var cachedCampaignData = { open: [], past: [] };
  var rewardFilter = 'available';
  var selectedRewards = new Set();

  function renderCampaigns(data) {
    var box = $('campaigns');
    if (!box) return;
    if (data) cachedCampaignData = data;
    function tabBtn(key, label) {
      return '<button type="button" class="' + (rewardFilter === key ? 'primary' : '') + '" data-reward-filter="' + key + '">' + label + '</button>';
    }
    var tabsHtml = '<div class="row" style="margin-bottom:12px;">' +
      tabBtn('available', 'Available') + tabBtn('my', 'My rewards') + tabBtn('past', 'Past rewards') + '</div>';

    var list;
    if (rewardFilter === 'past') list = cachedCampaignData.past || [];
    else if (rewardFilter === 'my') {
      var all = (cachedCampaignData.open || []).concat(cachedCampaignData.past || []);
      list = all.filter(function (c) {
        return myClaims.some(function (cl) { return cl.campaign_id === c.id; });
      });
    } else {
      list = cachedCampaignData.open || [];
    }

    if (!list.length) {
      box.innerHTML = tabsHtml + '<p class="hint">' + (
        rewardFilter === 'my' ? 'You have not applied for any rewards yet.'
        : rewardFilter === 'past' ? 'No past rewards yet.'
        : 'No rewards are open right now. Check back after the week locks.') + '</p>';
      return;
    }

    box.innerHTML = tabsHtml + '<div id="rewardsList"></div><div id="submitArea"></div>';
    var listHost = box.querySelector('#rewardsList');
    var pendingDetails = list.length;

    function renderSubmitArea() {
      var area = box.querySelector('#submitArea');
      if (!area) return;
      if (rewardFilter !== 'available') { area.innerHTML = ''; return; }
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'primary big';
      btn.style.marginTop = '12px';
      btn.textContent = selectedRewards.size
        ? 'Submit application (' + selectedRewards.size + ' selected)'
        : 'Submit application';
      btn.disabled = selectedRewards.size === 0;
      btn.addEventListener('click', submitSelectedRewards);
      area.innerHTML = '';
      area.appendChild(btn);
    }

    async function submitSelectedRewards() {
      var entries = [...selectedRewards].map(function (k) { return k.split(':'); });
      if (!entries.length) return;
      var ok = 0;
      var failed = [];
      for (var i = 0; i < entries.length; i++) {
        try {
          var r = await api(base() + '/rewards/claims', {
            method: 'POST',
            body: { campaignId: entries[i][0], itemId: entries[i][1] },
          });
          if (r && r.claim) ok++;
          else failed.push(entries[i][1]);
        } catch {
          failed.push(entries[i][1]);
        }
      }
      selectedRewards.clear();
      toast(ok ? ('Applied for ' + ok + ' reward(s).') : 'Could not apply. See rewards below for reasons.', ok > 0);
      loadMyStatus();
      loadCampaigns();
    }

    renderSubmitArea();

    list.forEach(function (c) {
      var wrap = document.createElement('div');
      wrap.innerHTML = '<h3>' + esc(c.title) + ' <span class="hint" style="font-weight:400;">' + esc(c.week_key) + '</span></h3><div data-items="' + esc(c.id) + '">Loading…</div>';
      listHost.appendChild(wrap);
      api(base() + '/rewards/campaigns/' + encodeURIComponent(c.id)).then(function (detail) {
        var host = wrap.querySelector('[data-items]');
        if (!host) return;
        host.innerHTML = '';
        var visibleCount = 0;
        (detail.items || []).forEach(function (entry) {
          var it = entry.item;
          var filled = (entry.counts.reserved || 0) + (entry.counts.pending_confirmation || 0) +
            (entry.counts.distributed || 0) + (entry.counts.received || 0);
          var claim = claimForItem(it.id);
          visibleCount++;
          var div = document.createElement('div');
          div.className = 'reward';
          var statusHtml;
          if (claim) {
            var label = claim.status === 'applied' ? 'Applied — waiting for week lock'
              : claim.status === 'reserved' ? 'Reserved — Slot #' + claim.slot_number
              : claim.status === 'pending_confirmation' ? 'Confirm your slot'
              : claim.status === 'distributed' ? 'I received it'
              : claim.status === 'received' ? 'Received — thank you'
              : claim.status === 'waitlisted' ? 'Waitlisted'
              : claim.status;
            statusHtml = (claim.status === 'pending_confirmation' || claim.status === 'distributed')
              ? '<button type="button" class="primary" data-claim-action="' + esc(claim.id) + '" data-claim-status="' + esc(claim.status) + '">' + label + '</button>'
              : '<button type="button" disabled>' + label + '</button>';
          } else if (rewardFilter === 'past') {
            statusHtml = '<button type="button" disabled>Closed</button>';
          } else if (myWeekly && !evaluateLocal(it.criteria, myWeekly)) {
            statusHtml = '<button type="button" disabled>Not eligible yet</button>';
          } else {
            var key = c.id + ':' + it.id;
            statusHtml = '<label class="checkline" style="flex-direction:row;align-items:center;gap:10px;margin:0;">' +
              '<input type="checkbox" data-select-reward="' + esc(key) + '"' + (selectedRewards.has(key) ? ' checked' : '') + ' style="width:auto;">' +
              '<span>' + (filled >= it.quantity ? 'Apply (joins waitlist)' : 'Apply for this reward') + '</span></label>';
          }
          div.innerHTML = '<div class="name">' + esc(it.name) + '</div>' +
            '<div class="req">' + esc(criteriaText(it.criteria)) + ' · ' + filled + ' of ' + esc(it.quantity) + ' claimed</div>' + statusHtml +
            (isAdmin ? '<button type="button" class="secondary" data-edit-item style="margin-top:8px;width:100%;">Edit</button>' : '');
          host.appendChild(div);
          var editBtn = div.querySelector('[data-edit-item]');
          if (editBtn) editBtn.addEventListener('click', function () { openEditReward(c.id, it); });
          var claimBtn = div.querySelector('[data-claim-action]');
          if (claimBtn) claimBtn.addEventListener('click', function () {
            var claimId = claimBtn.getAttribute('data-claim-action');
            var claimStatus = claimBtn.getAttribute('data-claim-status');
            var path = claimStatus === 'distributed' ? '/confirm-received' : '/confirm-promotion';
            api(base() + '/rewards/claims/' + encodeURIComponent(claimId) + path, { method: 'POST', body: {} })
              .then(function () { toast(claimStatus === 'distributed' ? 'Marked as received.' : 'Slot confirmed.', true); loadMyStatus(); })
              .catch(function (e) { toast(e.message); });
          });
          var checkbox = div.querySelector('[data-select-reward]');
          if (checkbox) checkbox.addEventListener('change', function () {
            var k2 = checkbox.getAttribute('data-select-reward');
            if (checkbox.checked) selectedRewards.add(k2);
            else selectedRewards.delete(k2);
            renderSubmitArea();
          });
        });
        if (!visibleCount) host.innerHTML = '<p class="hint">No rewards in this campaign yet.</p>';
      }).catch(function (err) {
        console.error('[guild-rewards] campaign detail failed:', err);
        var h = wrap.querySelector('[data-items]');
        if (h) h.textContent = 'Could not load rewards: ' + (err && err.message ? err.message : 'unknown error');
      }).finally(function () {
        pendingDetails--;
        if (pendingDetails <= 0) renderSubmitArea();
      });
    });

    box.querySelectorAll('[data-reward-filter]').forEach(function (b) {
      b.addEventListener('click', function () {
        rewardFilter = b.getAttribute('data-reward-filter');
        selectedRewards.clear();
        renderCampaigns(cachedCampaignData);
      });
    });
  }

  function loadCampaigns() {
    if (!guildId) return Promise.resolve();
    return Promise.all([
      api(base() + '/rewards/campaigns?status=open').catch(function () { return { campaigns: [] }; }),
      api(base() + '/rewards/campaigns?status=distributing').catch(function () { return { campaigns: [] }; }),
      api(base() + '/rewards/campaigns?status=closed').catch(function () { return { campaigns: [] }; }),
      api(base() + '/rewards/campaigns?status=completed').catch(function () { return { campaigns: [] }; }),
    ]).then(function (results) {
      cachedCampaignData = {
        open: (results[0].campaigns || []).concat(results[1].campaigns || []),
        past: (results[2].campaigns || []).concat(results[3].campaigns || []),
      };
      renderCampaigns(cachedCampaignData);
    });
  }

  function loadWeeks() {
    var box = $('weeksList');
    if (!box || !guildId) return Promise.resolve();
    return api(base() + '/activity/weeks').then(function (data) {
      if (!data.weeks || !data.weeks.length) { box.textContent = 'No weeks yet.'; return; }
      box.innerHTML = '<div class="weeks-grid">' + data.weeks.map(function (w) {
        return '<div class="reward week-card"><div class="name">Week ' + esc(w.week_key) + '</div>' +
          '<div class="req">' + esc(w.locked ? 'Locked' : 'Draft') + ' · ' + esc(w.players) + ' players · ' + esc(w.reports) + ' proofs (' + esc(w.images) + ' with screenshots)</div>' +
          '<button type="button" class="primary" data-week="' + esc(w.week_key) + '" style="width:100%;">View players</button></div>';
      }).join('') + '</div>';
      box.querySelectorAll('[data-week]').forEach(function (b) {
        b.addEventListener('click', function () { openWeekPlayers(b.getAttribute('data-week')); });
      });
    }).catch(function (e) { box.textContent = e.message; });
  }

  function openWeekPlayers(weekKey) {
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(var(--rgb-black), .72);z-index:9998;display:flex;align-items:flex-start;justify-content:center;padding:18px;overflow:auto;';
    var card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-raised);color:var(--text-primary);border:1px solid var(--border);border-radius:12px;padding:18px;max-width:720px;width:100%;max-height:92vh;overflow:auto;';
    card.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">' +
        '<h3 style="margin:0;">Week ' + esc(weekKey) + ' — Players</h3>' +
        '<button type="button" data-close>Close</button></div>' +
      '<div class="row" style="margin-top:12px;">' +
        '<input id="wSearch" type="text" placeholder="Search player…" style="flex:1;min-width:150px;">' +
        '<label class="checkline" style="flex-direction:row;align-items:center;gap:8px;margin:0;"><input id="wFlagged" type="checkbox" style="width:auto;"> Flagged only</label></div>' +
      '<div id="weekPlayers" class="hint">Loading…</div>';
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) overlay.remove(); });
    card.querySelector('[data-close]').addEventListener('click', function () { overlay.remove(); });

    function loadWeekPlayers() {
      var search = card.querySelector('#wSearch').value.trim();
      var flagged = card.querySelector('#wFlagged').checked ? '1' : '0';
      var listBox = card.querySelector('#weekPlayers');
      return api(base() + '/activity/players?week=' + encodeURIComponent(weekKey) + '&search=' + encodeURIComponent(search) + '&flaggedOnly=' + flagged)
        .then(function (data) {
          if (!data.players || !data.players.length) { listBox.textContent = 'No players found for this week.'; return; }
          listBox.innerHTML = data.players.map(function (p) {
            var pts = p.last_week_activity != null ? p.last_week_activity : p.weekly_activity_table;
            return '<div class="reward" style="display:flex;justify-content:space-between;align-items:center;gap:10px;">' +
              '<div><button type="button" class="secondary" data-week-player="' + esc(p.user_id) + '">' + esc(p.ign_registered || p.user_id) + '</button>' +
              '<div class="hint">' + esc(p.position || '-') + ' · Lv' + esc(p.level != null ? p.level : '-') + ' · ' + esc(p.membershipStatus || 'none') + '</div></div>' +
              '<div style="text-align:right;"><b>' + esc(pts) + '</b> pts<div class="hint">' + esc((p.evidence && p.evidence.reportsCount) || 0) + ' reports' + (p.flagged ? ' ⚠ flagged' : '') + '</div></div></div>';
          }).join('');
          listBox.querySelectorAll('[data-week-player]').forEach(function (b) {
            b.addEventListener('click', function () { openPlayerDetail(b.getAttribute('data-week-player'), weekKey); });
          });
        })
        .catch(function (e) { listBox.textContent = e.message; });
    }
    var wTimer = null;
    card.querySelector('#wFlagged').addEventListener('change', loadWeekPlayers);
    card.querySelector('#wSearch').addEventListener('input', function () {
      clearTimeout(wTimer);
      wTimer = setTimeout(loadWeekPlayers, 300);
    });
    loadWeekPlayers();
  }

  function openPlayerDetail(userId, weekKey) {
    api(base() + '/activity/players/' + encodeURIComponent(userId) + '/detail' + (weekKey ? '?week=' + encodeURIComponent(weekKey) : ''))
      .then(function (data) {
        var p = data.player || {};
        var pts = p.last_week_activity != null ? p.last_week_activity : p.weekly_activity_table;
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(var(--rgb-black), .72);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:18px;overflow:auto;';
        var card = document.createElement('div');
        card.style.cssText = 'background:var(--bg-raised);color:var(--text-primary);border:1px solid var(--border);border-radius:12px;padding:18px;max-width:720px;width:100%;max-height:92vh;overflow:auto;';
        var cardFields = '';
        if (p.card) {
          cardFields = Object.keys(p.card)
            .filter(function (k) { return p.card[k] !== null && p.card[k] !== undefined; })
            .map(function (k) { return esc(k.replace(/_/g, ' ')) + ': <b>' + esc(p.card[k]) + '</b>'; })
            .join(' · ');
        }
        var reportsHtml = (data.reports || []).map(function (r) {
          var row = r.row || {};
          var rowPts = row.last_week_activity != null ? row.last_week_activity : row.weekly_activity_table;
          return '<div style="border:1px solid var(--border);border-radius:8px;padding:10px;margin:8px 0;font-size:13px;">' +
            '<div>' + esc(new Date(r.submittedAt).toUTCString()) + ' · by ' + esc(r.submittedBy || '?') + ' · ' + esc(r.source || '') + '/' + esc(r.trustLevel || '') + ' · verification <b>' + esc((r.verification && r.verification.status) || 'unknown') + '</b></div>' +
            '<div style="margin-top:4px;">' + esc(row.name_raw || '') + ' — ' + esc(rowPts) + ' pts · ' + esc(row.position || '-') + ' · Lv' + esc(row.level != null ? row.level : '-') + '</div>' +
            (r.hasImage
              ? '<button type="button" class="primary" data-view-image="' + esc(r.reportId) + '" style="margin-top:8px;">View screenshot</button>'
              : '<div class="hint" style="margin-top:6px;">No stored screenshot</div>') +
            '</div>';
        }).join('') || '<p class="hint">No reports for this player this week.</p>';
        card.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">' +
            '<h3 style="margin:0;">' + esc(p.ign_registered || userId) + '</h3>' +
            '<button type="button" data-close>Close</button></div>' +
          '<p class="hint">User ' + esc(userId) + ' · Week ' + esc(data.week_key || '') + '</p>' +
          '<p><b>' + esc(pts) + '</b> activity points · ' + esc(p.position || '-') + ' · Level ' + esc(p.level != null ? p.level : '-') + ' · ' + esc(p.online_status || '-') + ' · Hero clears ' + esc(p.hero_realm_clears != null ? p.hero_realm_clears : '-') + ' · Rank ' + esc(p.activity_rank != null ? p.activity_rank : '-') + '</p>' +
          '<p style="font-size:13px;">Membership: <b>' + esc((data.membership && data.membership.status) || 'none') + '</b> · Verification: <b>' + esc(p.verification_status || 'unknown') + '</b> · Submitters: ' + esc(p.distinct_submitters != null ? p.distinct_submitters : '-') + ' · Agreeing: ' + esc(p.agreeing_reports != null ? p.agreeing_reports : '-') + '</p>' +
          (cardFields ? '<p style="font-size:13px;">' + cardFields + '</p>' : '') +
          ((p.consensus_flags || []).length ? '<p class="warn" style="font-size:13px;">Flags: ' + esc(p.consensus_flags.join(', ')) + '</p>' : '') +
          '<h4 style="margin:16px 0 8px;">Reports (' + ((data.reports || []).length) + ')</h4>' + reportsHtml;
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        overlay.addEventListener('click', function (ev) { if (ev.target === overlay) overlay.remove(); });
        card.querySelector('[data-close]').addEventListener('click', function () { overlay.remove(); });
        card.querySelectorAll('[data-view-image]').forEach(function (b) {
          b.addEventListener('click', function () {
            var lb = document.createElement('div');
            lb.style.cssText = 'position:fixed;inset:0;background:rgba(var(--rgb-black), .92);z-index:10000;display:flex;align-items:center;justify-content:center;padding:14px;cursor:zoom-out;';
            var img = document.createElement('img');
            img.src = base() + '/activity/reports/' + encodeURIComponent(b.getAttribute('data-view-image')) + '/image';
            img.alt = 'Guild screenshot';
            img.style.cssText = 'max-width:96vw;max-height:96vh;border-radius:10px;';
            lb.appendChild(img);
            document.body.appendChild(lb);
            lb.addEventListener('click', function () { lb.remove(); });
          });
        });
      })
      .catch(function (e) { toast(e.message); });
  }

  function openEditReward(campaignId, item) {
    var firstNumeric = null;
    var conditions0 = (item.criteria && item.criteria.conditions) || [];
    for (var i = 0; i < conditions0.length; i++) {
      if (['last_week_activity', 'weekly_activity_table', 'hero_realm_clears', 'level', 'activity_rank'].indexOf(conditions0[i].field) >= 0) {
        firstNumeric = conditions0[i];
        break;
      }
    }
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(var(--rgb-black), .72);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:18px;';
    var card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-raised);color:var(--text-primary);border:1px solid var(--border);border-radius:12px;padding:18px;max-width:480px;width:100%;margin-top:10vh;';
    card.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;">' +
        '<h3 style="margin:0;">Edit reward</h3>' +
        '<button type="button" data-close>Close</button></div>' +
      '<label>Reward name <input id="eName" type="text" required maxlength="80" value="' + esc(item.name) + '"></label>' +
      '<label>Required activity points <input id="ePoints" type="number" min="0" required value="' + esc(firstNumeric ? firstNumeric.value : '') + '"></label>' +
      '<label>Quantity <input id="eQty" type="number" min="1" required value="' + esc(item.quantity) + '"></label>' +
      '<div class="row"><button type="button" class="primary" data-save style="flex:1;">Save</button>' +
      '<button type="button" data-del style="flex:1;background:var(--danger);">Delete reward</button></div>';
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) overlay.remove(); });
    card.querySelector('[data-close]').addEventListener('click', function () { overlay.remove(); });
    card.querySelector('[data-save]').addEventListener('click', function () {
      var conditions = JSON.parse(JSON.stringify(conditions0));
      var points = Number(card.querySelector('#ePoints').value);
      if (!Number.isFinite(points)) { toast('Enter required activity points.'); return; }
      var idx = -1;
      for (var j = 0; j < conditions.length; j++) {
        if (['last_week_activity', 'weekly_activity_table', 'hero_realm_clears', 'level', 'activity_rank'].indexOf(conditions[j].field) >= 0) { idx = j; break; }
      }
      if (idx >= 0) conditions[idx].value = points;
      else conditions.unshift({ field: 'last_week_activity', op: '>=', value: points });
      api(base() + '/rewards/campaigns/' + encodeURIComponent(campaignId) + '/items/' + encodeURIComponent(item.id), {
        method: 'PATCH',
        body: {
          name: card.querySelector('#eName').value.trim(),
          quantity: Number(card.querySelector('#eQty').value),
          criteria: { logic: (item.criteria && item.criteria.logic) || 'AND', conditions: conditions },
        },
      }).then(function () {
        toast('Reward updated.', true);
        overlay.remove();
        loadCampaigns();
      }).catch(function (e) { toast(e.message); });
    });
    card.querySelector('[data-del]').addEventListener('click', function () {
      if (!window.confirm('Delete reward "' + item.name + '"?')) return;
      api(base() + '/rewards/campaigns/' + encodeURIComponent(campaignId) + '/items/' + encodeURIComponent(item.id), { method: 'DELETE' })
        .then(function () {
          toast('Reward deleted.', true);
          overlay.remove();
          loadCampaigns();
        })
        .catch(function (e) { toast(e.message); });
    });
  }

  function loadAll() {
    if (!guildId) return;
    Promise.allSettled([loadOverview(), loadMyStatus(), loadCampaigns()]);
  }

  // File picker preview
  $('screenshot').addEventListener('change', function () {
    var f = this.files && this.files[0];
    var label = $('fileLabel');
    var img = $('filePreview');
    if (f) {
      label.textContent = f.name;
      $('dropZone').classList.add('filled');
      img.hidden = false;
      img.src = URL.createObjectURL(f);
    } else {
      label.textContent = 'Tap to choose or drop your screenshot';
      $('dropZone').classList.remove('filled');
      img.hidden = true;
      img.removeAttribute('src');
    }
  });

  $('guildContinueBtn').addEventListener('click', function () {
    var v = $('guildId').value.trim();
    if (!v) { toast('Paste your guild ID first.'); return; }
    selectMainGuild(v);
  });
  $('guildChangeBtn').addEventListener('click', showGuildPicker);

  $('membershipBtn').addEventListener('click', function () {
    api(base() + '/activity/membership/request', { method: 'POST', body: {} })
      .then(function () {
        membershipStatus = 'pending';
        toast('Request sent. A guild leader needs to approve you.', true);
        refreshGates();
      })
      .catch(function (e) { toast(e.message); });
  });

  function loadMemberRequests() {
    var box = $('memberRequests');
    if (!box || !guildId) return;
    api(base() + '/rewards/memberships?status=pending')
      .then(function (d) {
        var list = d.memberships || [];
        if (!list.length) { box.textContent = 'No pending requests.'; return; }
        box.innerHTML = '';
        list.forEach(function (m) {
          var row = document.createElement('div');
          row.className = 'reward';
          row.innerHTML = '<b>' + esc(m.ign_snapshot || m.user_id) + '</b> <span class="hint">' + esc(m.user_id) + '</span><br>' +
            '<button type="button" class="secondary" data-approve="' + esc(m.user_id) + '">Approve</button> ' +
            '<button type="button" data-reject="' + esc(m.user_id) + '">Reject</button>';
          box.appendChild(row);
        });
      })
      .catch(function (e) { box.textContent = e.message; });
  }
  $('memberRefreshBtn')?.addEventListener('click', loadMemberRequests);
  $('memberRequests')?.addEventListener('click', function (ev) {
    var approveBtn = ev.target.closest('[data-approve]');
    var rejectBtn = ev.target.closest('[data-reject]');
    var targetId = approveBtn?.getAttribute('data-approve') || rejectBtn?.getAttribute('data-reject');
    if (!targetId) return;
    api(base() + '/rewards/memberships/' + encodeURIComponent(targetId) + '/review', {
      method: 'POST',
      body: { approve: Boolean(approveBtn) },
    }).then(function () {
      toast(approveBtn ? 'Member approved.' : 'Request rejected.', true);
      loadMemberRequests();
      loadMembership().then(function () { applyNameplate(nameplate); });
    }).catch(function (e) { toast(e.message); });
  });

  $('profileForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var ignVal = $('pIgn').value.trim();
    var uidVal = $('pUid').value.trim();
    if (!ignVal) { toast('Type your game name.'); return; }
    api('/api/user/profile/update', {
      method: 'POST',
      body: { game_username: ignVal, game_uid: uidVal },
    }).then(function () {
      nameplate = { ign: ignVal, uid: uidVal || null };
      toast('Profile saved. You will not be asked again.', true);
      applyNameplate(nameplate);
    }).catch(function (e) { toast(e.message); });
  });

  $('uploadForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!guildId) { toast('Choose your guild first.'); showGuildPicker(); return; }
    if (!nameplate.ign) { toast('Set up your profile first (above).'); return; }
    var file = $('screenshot').files[0];
    if (!file) { toast('Choose your screenshot first.'); return; }
    var fd = new FormData();
    fd.append('screenshot', file);
    // No IGN/UID fields: server resolves both from your nameplate.
    var box = $('reportBox');
    box.hidden = false;
    box.innerHTML = '<p class="hint">Checking your screenshot…</p>';
    api(base() + '/activity/reports', { method: 'POST', body: fd })
      .then(function (data) { pollReport(data.reportId); })
      .catch(function (e) { box.innerHTML = '<div class="result badbox"><div class="big">Upload failed</div><p>' + esc(e.message) + '</p></div>'; });
  });

  // ---- Simple leader reward creation (top-right + Add reward panel) ----
  function isoWeekKeyOf(date) {
    var d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    var dayNum = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - dayNum + 3);
    var firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    var fDay = (firstThu.getUTCDay() + 6) % 7;
    firstThu.setUTCDate(firstThu.getUTCDate() - fDay + 3);
    var week = 1 + Math.round((d - firstThu) / (7 * 86400000));
    return d.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
  }
  function targetWeekKey() { return isoWeekKeyOf(new Date(Date.now() - 7 * 86400000)); }
  function submissionWeekKey() { return isoWeekKeyOf(new Date()); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtLocalInput(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
      'T' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }
  function cycleDeadlineInstant(weekday, timeStr, repeat, interval) {
    var parts = String(timeStr || '18:00').split(':');
    var hh = Number.parseInt(parts[0], 10) || 18;
    var mm = Number.parseInt(parts[1], 10) || 0;
    var now = new Date();
    var monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    var cand = new Date(monday.getTime() + (((weekday + 6) % 7) * 86400000) + (hh * 3600000) + (mm * 60000));
    if (cand.getTime() <= now.getTime()) {
      if (repeat === 'month') cand.setUTCMonth(cand.getUTCMonth() + interval);
      else cand = new Date(cand.getTime() + interval * 7 * 86400000);
    }
    return cand;
  }
  function nextCycleDeadline(cand, repeat, interval) {
    var nxt = new Date(cand.getTime());
    if (repeat === 'month') nxt.setUTCMonth(nxt.getUTCMonth() + interval);
    else nxt = new Date(nxt.getTime() + interval * 7 * 86400000);
    return nxt;
  }

  var rDeadlineEl = $('rDeadline');
  if (rDeadlineEl) rDeadlineEl.value = fmtLocalInput(cycleDeadlineInstant(0, '18:00', '1week', 1));

  $('rRecurring')?.addEventListener('change', function () {
    var on = $('rRecurring').checked;
    $('rCycleFields').hidden = !on;
    $('rDeadlineWrap').hidden = on;
  });

  $('addRewardBtn')?.addEventListener('click', function () {
    var panel = $('rewardPanel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (guildId) { loadMemberRequests(); loadWeeks(); }
    }
  });
  // Player search/filter live inside the week modal (openWeekPlayers).

  $('rewardForm')?.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    if (!guildId) { toast('Choose your guild first.'); showGuildPicker(); return; }
    var name = $('rName').value.trim();
    var points = Number($('rPoints').value);
    var qty = Number($('rQty').value);
    if (!name || !Number.isFinite(points) || !Number.isInteger(qty) || qty < 1) {
      toast('Fill reward name, required points and quantity.');
      return;
    }
    var item = {
      name: name,
      quantity: qty,
      criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: points }] },
    };
    try {
      if ($('rRecurring').checked) {
        var repeat = $('rRepeat').value;
        var interval = repeat === '2week' ? 2 : 1;
        var weekday = Number($('rCycleWeekday').value);
        var cycTime = $('rCycleTime').value || '18:00';
        var cand = cycleDeadlineInstant(weekday, cycTime, repeat, interval);
        var opens = new Date(cand.getTime() + 60000);
        var nextCand = nextCycleDeadline(cand, repeat, interval);
        var body = {
          name: 'Repeating rewards',
          recurrence_type: repeat === 'month' ? 'monthly_day' : 'weekly',
          recurrence_interval: interval,
          timezone: 'UTC',
          start_at: opens.toISOString(),
          run_time: pad2(opens.getUTCHours()) + ':' + pad2(opens.getUTCMinutes()),
          duration_hours: Math.round(((nextCand - opens) / 3600000) * 100) / 100,
          auto_open: true,
          dataset_week_offset_weeks: -1,
          submission_deadline_weekday: weekday,
          submission_deadline_time: cycTime,
          submission_deadline_timezone: 'UTC',
          items: [item],
        };
        await api(base() + '/rewards/schedules', { method: 'POST', body: body });
        toast('Repeating reward created. First runs ' + opens.toUTCString() + '.', true);
              } else {
        var deadlineMs = new Date($('rDeadline').value).getTime();
        if (!Number.isFinite(deadlineMs)) { toast('Choose a claim deadline.'); return; }
        var target = targetWeekKey();
        var listData = await api(base() + '/rewards/campaigns').catch(function () { return { campaigns: [] }; });
        var existing = (listData.campaigns || []).find(function (c) {
          return c.week_key === target && (c.status === 'draft' || c.status === 'open');
        });
        var campaignId;
        if (!existing) {
          var created = await api(base() + '/rewards/campaigns', {
            method: 'POST',
            body: { title: 'Guild Rewards', weekKey: target, closesAt: deadlineMs, items: [item] },
          });
          campaignId = created.campaign.id;
        } else {
          campaignId = existing.id;
          await api(base() + '/rewards/campaigns/' + encodeURIComponent(existing.id) + '/items', { method: 'POST', body: item });
        }
        // If the week snapshot is already locked, open immediately so
        // members can see/select it without a second leader step.
        var opened = false;
        try {
          try { await api(base() + '/activity/weekly/build-lock', { method: 'POST', body: { weekKey: submissionWeekKey() } }); } catch {}
          await api(base() + '/rewards/campaigns/' + encodeURIComponent(campaignId) + '/open', { method: 'POST', body: {} });
          opened = true;
        } catch {}
        toast(opened
          ? 'Reward added and now open for members.'
          : 'Reward added as draft. Press "Lock week & open rewards" when ready.', true);
        loadCampaigns();
      }
    } catch (e) {
      toast(e.message);
    }
  });


  // Init: sign-in state -> nameplate -> guild.
  (async function init() {
    try {
      var authRes = await fetch('/auth/user', { credentials: 'same-origin' });
      var auth = authRes.ok ? await authRes.json() : null;
      if (!auth || !auth.loggedIn) {
        $('identityBar').innerHTML = 'Please <a href="/" style="color:var(--accent-text);">sign in with Discord</a> to continue.';
        return;
      }
      isAdmin = auth.user?.role === 'owner' || auth.user?.role === 'server_admin';
      if (isAdmin) $('addRewardBtn').hidden = false;

      var npData = null;
      try {
        var npRes = await fetch('/api/guild-rewards/nameplate', { credentials: 'same-origin' });
        npData = npRes.ok ? await npRes.json() : null;
      } catch {}
      nameplate = (npData && npData.nameplate) || { ign: null, uid: null };

      // Guild first: pick the main guild before profile/upload/rewards.
      var guildData = null;
      try {
        var gRes = await fetch('/api/guild-rewards/my-guilds', { credentials: 'same-origin' });
        guildData = gRes.ok ? await gRes.json() : null;
      } catch {}
      userGuilds = (guildData && guildData.guilds) || [];
      var savedMain = (guildData && guildData.mainGuildId) || null;
      var resolvedMain = (guildData && guildData.resolvedMainGuildId) || null;
      var urlGuild = new URLSearchParams(location.search).get('guild') || '';
      // Accepted guild wins: explicit URL link first, then the server-resolved
      // main (approved guild), then any saved/local selection.
      var candidate = urlGuild || resolvedMain || savedMain || localStorage.getItem('moonstomper_guild') || guildId;
      if (candidate && (!userGuilds.length || userGuilds.some(function (g) { return g.id === String(candidate); }))) {
        guildId = String(candidate);
        if (!urlGuild && resolvedMain && guildId === resolvedMain && savedMain !== resolvedMain) {
          try { await api('/api/guild-rewards/main-guild', { method: 'POST', body: { guildId: guildId } }); } catch {}
        }
      } else if (!guildId && userGuilds.length === 1) {
        guildId = String(userGuilds[0].id);
        try { await api('/api/guild-rewards/main-guild', { method: 'POST', body: { guildId: guildId } }); } catch {}
      } else {
        guildId = '';
      }

      if (guildId) {
        localStorage.setItem('gr_guild_id', guildId);
        localStorage.setItem('moonstomper_guild', guildId);
        showGuildChip();
        await loadMembership();
        applyNameplate(nameplate);
      } else {
        showGuildPicker();
        applyNameplate(nameplate);
      }
    } catch {
      $('identityBar').textContent = 'Could not check your profile. Please refresh.';
    }
  })();
})();
