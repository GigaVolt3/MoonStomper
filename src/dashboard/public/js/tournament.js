    function syncThemeToggle() {
      const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      const btn = document.getElementById('theme-toggle-btn');
      const text = document.getElementById('theme-text');
      if (btn) btn.setAttribute('aria-label', current === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
      if (text) text.textContent = current === 'light' ? 'Light theme' : 'Dark theme';
    }

    function toggleTournamentTheme() {
      const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', current);
      try { localStorage.setItem('theme', current); localStorage.setItem('wiki-theme', current); } catch {}
      syncThemeToggle();
    }

    const urlParams = new URLSearchParams(window.location.search);
    let pathId = window.location.pathname.split('/').filter(Boolean).pop();
    if (pathId === 'tournament.html' || pathId === 'tournaments' || pathId === 'tournament' || !pathId) pathId = null;
    const eventId = urlParams.get('eventId') || urlParams.get('id') || pathId || 'active';
    let canManageTournament = false;


    function esc(str) {
      if (typeof window.escapeHtml === 'function') return window.escapeHtml(str);
      return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // Normalise ms numbers, second numbers and ISO/date strings for list ordering.
    function listTimeMs(value) {
      if (value === null || value === undefined || value === '') return 0;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return 0;
        return value < 1e12 ? value * 1000 : value;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return 0;
        if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
          const num = Number(trimmed);
          if (!Number.isFinite(num)) return 0;
          return num < 1e12 ? num * 1000 : num;
        }
        const parsed = Date.parse(trimmed);
        return Number.isFinite(parsed) ? parsed : 0;
      }
      if (value instanceof Date) {
        const ms = value.getTime();
        return Number.isFinite(ms) ? ms : 0;
      }
      return 0;
    }

    async function tnOverlay() {
      return import('/js/overlay.js');
    }
        async function tnDestructive(opts) {
      const { showDestructiveConfirm } = await tnOverlay();
      return showDestructiveConfirm(opts);
    }






    let _bracketMeta = { finalMatchIds: new Set(), finalGames: [], finalStartRound: 1 };
    let _maxLives = 1;

    function detectFinalAndReset(nodes, edges, byId, depth) {
      const finalMatchIds = new Set();
      let finalGames = [];





      const competitive = nodes
        .filter(n => !n.isPlacement && !n.isBye && !n.isConsolation)
        .sort((a, b) => (depth[b.id] || 0) - (depth[a.id] || 0) || (b.round || 1) - (a.round || 1) || String(a.id).localeCompare(String(b.id)));

      const seen = new Set();
      const chains = [];
      for (const start of competitive) {
        if (seen.has(start.id)) continue;
        const chain = [start];
        seen.add(start.id);
        let cur = start;
        for (;;) {
          const prevRound = (cur.round || 1) - 1;
          if (prevRound < 1) break;
          const curPlayers = cur.playerIds.filter(k => !String(k).includes('BYE'));
          const flowIns = competitive.filter(n =>
            !seen.has(n.id) && (n.round || 1) === prevRound &&
            curPlayers.every(k => n.playerIds.includes(k))
          );
          if (flowIns.length !== 1) break;
          const prev = flowIns[0];
          chain.unshift(prev);
          seen.add(prev.id);
          cur = prev;
        }
        chains.push(chain);
      }


      let bestChain = null;
      let bestDepth = -1;
      for (const chain of chains) {
        const maxDepth = Math.max(...chain.map(n => depth[n.id] || 0));
        if (maxDepth > bestDepth) {
          bestDepth = maxDepth;
          bestChain = chain;
        }
      }
      if (bestChain && bestChain.length > 0) {
        finalGames = bestChain.sort((a, b) => (a.round || 1) - (b.round || 1));
        finalGames.forEach(n => finalMatchIds.add(n.id));
      }

      return {
        finalMatchIds,
        finalGames,
        finalStartRound: finalGames.length > 0 ? (finalGames[0].round || 1) : Math.max(...nodes.map(n => n.round || 1), 1)
      };
    }

    function getRoundLabel(rNum, maxRound, matchCount, roundMatches) {
      const isPlacement = m => m.isPlacement || m.is_placement_match === 1;
      const isConsolation = m => m.isConsolation || m.is_consolation === 1;
      const hasPlacement = roundMatches && roundMatches.some(m => isPlacement(m));
      const allLosers = roundMatches && roundMatches.every(m => isConsolation(m));
      const realInCol = (roundMatches || []).filter(m => !isPlacement(m));
      const finalInCol = realInCol.filter(m => _bracketMeta.finalMatchIds.has(m.id));

      const gameLabel = (match) => {
        const gameNum = _bracketMeta.finalGames.findIndex(f => f.id === match.id) + 1;
        return gameNum > 1 ? ` • Game ${gameNum}` : '';
      };

      if (hasPlacement && finalInCol.length > 0) {
        return { text: `Round ${rNum} • Grand Final${gameLabel(finalInCol[0])}`, cls: 'final' };
      }
      if (hasPlacement && !realInCol.length) {


        return { text: 'Placement Deciders', cls: 'placement' };
      }
      if (finalInCol.length > 0) {
        return { text: `Round ${rNum} • Grand Final${gameLabel(finalInCol[0])}`, cls: 'final' };
      }

      if (maxRound === 1) {
        if (matchCount === 1) return { text: `Round ${rNum} • Championship Final`, cls: 'final' };
        if (matchCount === 2) return { text: `Round ${rNum} • Semi-Finals`, cls: 'semi' };
        return { text: `Round ${rNum}`, cls: 'regular' };
      }

      const finalStartRound = _bracketMeta.finalStartRound || maxRound;
      if (rNum === finalStartRound - 1) {
        if (matchCount === 1) return { text: `Round ${rNum} • Semi-Finals`, cls: 'semi' };
        if (matchCount <= 4) return { text: `Round ${rNum} • Semi-Finals`, cls: 'semi' };
      }
      if (rNum === finalStartRound - 2 && matchCount <= 8) return { text: `Round ${rNum} • Quarter-Finals`, cls: 'quarter' };
      if (allLosers) return { text: `Round ${rNum} • Losers Bracket`, cls: 'regular' };
      return { text: `Round ${rNum}`, cls: 'regular' };
    }

    function getMatchTypeTag(m, rNum, maxRound) {
      const isPlacement = m.isPlacement || m.is_placement_match === 1;
      const isConsolation = m.isConsolation || m.is_consolation === 1;
      const playerIds = m.player_ids || (m.players || []).map(p => p.key);
      if (isPlacement) return { tag: 'Placement Decider', color: 'var(--ds-info)', bg: 'var(--ds-info-soft)' };
      if (isConsolation) {
        if (rNum === _bracketMeta.finalStartRound - 1) return { tag: 'Losers Final', color: 'var(--ds-danger)', bg: 'var(--ds-danger-soft)' };
        return { tag: 'Losers Bracket', color: 'var(--ds-danger)', bg: 'var(--ds-danger-soft)' };
      }
      const isBye = (playerIds || []).some(p => String(p).includes('BYE'));
      if (isBye) return { tag: 'BYE round', color: 'var(--ds-text-muted)', bg: 'var(--ds-surface)' };
      if (_bracketMeta.finalMatchIds.has(m.id)) {
        const gameNum = _bracketMeta.finalGames.findIndex(f => f.id === m.id) + 1;
        const gLabel = gameNum > 1 ? ` • Game ${gameNum}` : '';
        return { tag: `Grand Final${gLabel}`, color: 'var(--ds-accent)', bg: 'var(--ds-accent-soft)' };
      }
      if (rNum === _bracketMeta.finalStartRound - 1) return { tag: 'Semi-Finals', color: 'var(--ds-info)', bg: 'var(--ds-info-soft)' };
      if (rNum === _bracketMeta.finalStartRound - 2) return { tag: 'Quarter-Finals', color: 'var(--ds-info)', bg: 'var(--ds-info-soft)' };
      return { tag: 'Winners Bracket', color: 'var(--ds-info)', bg: 'var(--ds-info-soft)' };
    }


    async function apiFetch(url, opts = {}) {
      const isGet = !opts.method || opts.method.toUpperCase() === 'GET';
      let targetUrl = url;
      if (isGet) {
        const sep = targetUrl.includes('?') ? '&' : '?';
        targetUrl += `${sep}_t=${Date.now()}`;
      }
      const headers = {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        // Without it the server ignores the body and still answers "saved".
        ...(typeof opts.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {})
      };
      return fetch(targetUrl, { credentials: 'include', cache: 'no-store', ...opts, headers });
    }

    async function parseJsonResponse(res) {
      try {
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const text = await res.text();


        if (contentType.includes('text/html') || text.trim().startsWith('<')) {
          const textWithoutCode = text.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '');
          const cleanMsg = textWithoutCode.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Web server is offline or restarting';
          return { offline: true, error: cleanMsg };
        }

        try {
          return JSON.parse(text);
        } catch {
          return { offline: true, error: 'Invalid server response format' };
        }
      } catch {
        return { offline: true, error: 'Failed to read server response' };
      }
    }




    function eventStatusLabel(status) {
      const s = String(status || '').toLowerCase();
      if (s === 'in_progress' || s === 'live' || s === 'active') return 'Live';
      if (s === 'published' || s === 'open' || s === 'upcoming' || s === 'scheduled') return 'Registration Open';
      if (s === 'paused') return 'Paused';
      if (s === 'completed' || s === 'ended' || s === 'archived') return 'Completed';
      if (s === 'cancelled') return 'Cancelled';
      return status || 'Registration Open';
    }

    function renderHeader(event, myRegistration = null) {
      const el = document.getElementById('tourney-header');
      const startDate = new Date(event.start_time);
      const dateStr = Number.isNaN(startDate.getTime())
        ? String(event.start_time || '')
        : startDate.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      const statusLower = String(event.status || '').toLowerCase();
      const regCloseMs = listTimeMs(event.reg_close_time);
      const isClosedByTime = regCloseMs > 0 && Date.now() >= regCloseMs;
      const hasPodiumWinner = Boolean(event.podium && (event.podium['1st'] || event.podium['1']));
      const canSignUp = ['published', 'open', 'upcoming', 'scheduled'].includes(statusLower)
        && !isClosedByTime
        && !hasPodiumWinner;
      const signUpLabel = (myRegistration || event.my_registration) ? 'Edit sign-up' : 'Sign up';
      const hostDisplay = getCleanDisplay(event.leader_display || event.leader_id);
      el.innerHTML = `
        ${event.banner_url ? `<img src="${esc(event.banner_url)}" class="banner-img" alt="Banner">` : ''}
        <h1>
          ${esc(event.title)}
          <span class="format-badge">${esc(event.tournament_format || '1v1')}${event.tournament_format === '3v3' ? ` · ${event.team_mode === 'fixed' ? 'Fixed teams' : 'Random teams'}` : ''}</span>
        </h1>
        <div class="desc">${esc(event.description || 'No description provided.')}</div>
        <div class="meta-grid">
          <div>
            <div class="meta-label">Championship Reward</div>
            <div class="meta-val meta-val-accent">${esc(event.reward || 'Trophy')}</div>
          </div>
          <div>
            <div class="meta-label">Event Date</div>
            <div class="meta-val">${dateStr}</div>
          </div>
          <div>
            <div class="meta-label">Host</div>
            <div class="meta-val">${esc(hostDisplay)}</div>
          </div>
          <div>
            <div class="meta-label">Status</div>
            <div class="meta-val">${esc(eventStatusLabel(event.status))}</div>
          </div>
        </div>
        ${canSignUp ? `
          <div style="margin-top:16px;">
            <a href="/user-events?signup=${encodeURIComponent(event.id)}" class="btn btn-primary" style="display:inline-flex; align-items:center; text-decoration:none;">${signUpLabel}</a>
          </div>
        ` : ''}
      `;
    }


    function resolvePodiumDisplay(rawVal, participants) {
      if (!rawVal) return '';
      const rawStr = typeof rawVal === 'object'
        ? String(rawVal.display || rawVal.label || rawVal.key || rawVal.user_id || '')
        : String(rawVal);
      if (rawStr.includes('|')) {
        return rawStr.split('|').map(part => resolvePodiumDisplay(part.trim(), participants)).filter(Boolean).join(' + ');
      }
      const parts = parseKeyParts(rawVal);
      if (parts.userId && Array.isArray(participants)) {
        const match = participants.find(p => String(p.user_id || p.userId || '') === parts.userId);
        if (match) return getCleanDisplay(match);
      }
      if (Array.isArray(participants) && parts.rawStr) {
        const lower = parts.rawStr.toLowerCase();
        const match = participants.find(p => {
          const uname = String(p.username || '').toLowerCase();
          const ign = String(p.ign || '').toLowerCase();
          const disp = String(p.display || '').toLowerCase();
          return (uname && uname === lower) || (ign && ign === lower) || (disp && disp === lower);
        });
        if (match) return getCleanDisplay(match);
      }
      return getCleanDisplay(rawVal);
    }

    function renderPodium(podium, participants) {
      const container = document.getElementById('podium-container');
      const grid = document.getElementById('podium-grid');
      if (!podium || Object.keys(podium).length === 0) {
        // A reopened final takes its winners off the page.
        container.style.display = 'none';
        grid.innerHTML = '';
        return;
      }
      container.style.display = 'block';

      const medals = [
        { key: '1st', icon: '', rank: '1st Place Champion', cls: 'first' },
        { key: '2nd', icon: '', rank: '2nd Place Runner-Up', cls: 'second' },
        { key: '3rd', icon: '', rank: '3rd Place', cls: 'third' }
      ];
      grid.innerHTML = medals.filter(m => podium[m.key]).map(m => {
        const lbl = resolvePodiumDisplay(podium[m.key], participants);
        return `
          <div class="podium-card ${m.cls}">
            <div class="podium-icon">${m.icon}</div>
            <div class="podium-rank">${m.rank}</div>
            <div class="podium-name">${esc(lbl)}</div>
          </div>
        `;
      }).join('');
    }


    let _zoomScale = 1.0;
    let _isPanning = false;
    let _panStartX = 0;
    let _panStartY = 0;
    let _panScrollLeft = 0;
    let _panScrollTop = 0;

    function applyZoom(scale) {
      _zoomScale = Math.max(0.25, Math.min(2.5, scale));
      const canvas = document.getElementById('bracket-canvas');
      const display = document.getElementById('zoom-level-display');
      if (canvas) canvas.style.transform = `scale(${_zoomScale})`;
      if (display) display.textContent = `${Math.round(_zoomScale * 100)}%`;
    }

    function initPanZoomListeners() {
      const viewport = document.getElementById('bracket-viewport');
      const canvas = document.getElementById('bracket-canvas');
      if (!viewport || viewport.dataset.panInitialized) return;
      viewport.dataset.panInitialized = 'true';


      document.getElementById('btn-zoom-in')?.addEventListener('click', () => applyZoom(_zoomScale + 0.15));
      document.getElementById('btn-zoom-out')?.addEventListener('click', () => applyZoom(_zoomScale - 0.15));
      document.getElementById('btn-zoom-reset')?.addEventListener('click', () => applyZoom(1.0));

      document.getElementById('btn-fit-screen')?.addEventListener('click', () => {
        if (!canvas) return;
        const vWidth = viewport.clientWidth - 48;
        const vHeight = viewport.clientHeight - 48;
        const cWidth = canvas.scrollWidth || 1000;
        const cHeight = canvas.scrollHeight || 600;
        const scaleX = vWidth / cWidth;
        const scaleY = vHeight / cHeight;
        const fitScale = Math.min(scaleX, scaleY, 1.0);
        applyZoom(fitScale);
        viewport.scrollLeft = 0;
        viewport.scrollTop = 0;
      });


      viewport.addEventListener('mousedown', (e) => {
        if (e.target.closest('button, select, input, option')) return;
        _isPanning = true;
        viewport.classList.add('panning');
        _panStartX = e.pageX - viewport.offsetLeft;
        _panStartY = e.pageY - viewport.offsetTop;
        _panScrollLeft = viewport.scrollLeft;
        _panScrollTop = viewport.scrollTop;
      });

      window.addEventListener('mousemove', (e) => {
        if (!_isPanning) return;
        e.preventDefault();
        const x = e.pageX - viewport.offsetLeft;
        const y = e.pageY - viewport.offsetTop;
        const walkX = (x - _panStartX);
        const walkY = (y - _panStartY);
        viewport.scrollLeft = _panScrollLeft - walkX;
        viewport.scrollTop = _panScrollTop - walkY;
      });

      window.addEventListener('mouseup', () => {
        _isPanning = false;
        viewport.classList.remove('panning');
      });


      viewport.addEventListener('wheel', (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.1 : -0.1;
          applyZoom(_zoomScale + delta);
        }
      }, { passive: false });
    }
    let _cooldownTickerInterval = null;

    function startLiveCooldownTicking() {
      if (_cooldownTickerInterval) clearInterval(_cooldownTickerInterval);

      const updateTimers = () => {
        const badges = document.querySelectorAll('.status-badge[data-cooldown-until]');
        if (badges.length === 0) return;

        const now = Date.now();
        badges.forEach(badge => {
          const cdUntil = parseInt(badge.dataset.cooldownUntil, 10);
          if (isNaN(cdUntil)) return;

          const remMs = cdUntil - now;
          if (remMs > 0) {
            const remMin = Math.floor(remMs / 60000);
            const remSec = Math.floor((remMs % 60000) / 1000);
            badge.textContent = `Break (${remMin}:${String(remSec).padStart(2, '0')})`;
          } else {
            badge.removeAttribute('data-cooldown-until');
            badge.textContent = 'In Progress';

            _lastMatchHash = '';
            loadTournamentData(true);
          }
        });
      };

      updateTimers();
      _cooldownTickerInterval = setInterval(updateTimers, 1000);
    }








    function normalizeMatch(m, idx) {
      const playerIds = (m.player_ids || []).map(k => String(k));
      const players = (m.players && m.players.length
        ? m.players.map(p => ({ ...p, label: p.isBye ? (p.label || 'BYE') : getCleanDisplay(p) }))
        : playerIds.map(k => {
          const isByeKey = String(k).includes('BYE');
          return { key: k, label: isByeKey ? 'BYE (Auto-Advance)' : getCleanDisplay(k), isBye: isByeKey };
        }));
      const winnerKey = m.winner ? m.winner.key : (m.winner_id ? String(m.winner_id) : null);
      const isBye = playerIds.some(k => String(k).includes('BYE'));
      const isPlacement = m.isPlacement || m.is_placement_match === 1;
      const isConsolation = m.isConsolation || m.is_consolation === 1;
      const isCompleted = m.status === 'completed';
      const isCancelled = m.status === 'cancelled';

      return {
        id: String(m.id || `m${idx}`),
        matchNumber: m.match_number || (idx + 1),
        round: m.round || 1,
        status: m.status || 'pending',
        created_at: m.created_at || 0,
        updated_at: m.updated_at || 0,
        isCompleted,
        isCancelled,
        isBye,
        isPlacement,
        isConsolation,
        cooldownUntil: m.cooldown_until || 0,
        playerIds,
        players,
        winnerKey,

        lossesBefore: {},
        lossesAfter: {},
        eliminated: {},
        survived: {},
        entryType: {}
      };
    }


    function sortMatchesDeterministic(matches) {
      return matches.slice().sort((a, b) => {
        const ta = a.created_at || a.updated_at || 0;
        const tb = b.created_at || b.updated_at || 0;
        if (ta !== tb) return ta - tb;
        if ((a.round || 1) !== (b.round || 1)) return (a.round || 1) - (b.round || 1);
        if ((a.match_number || 0) !== (b.match_number || 0)) return (a.match_number || 0) - (b.match_number || 0);
        return String(a.id).localeCompare(String(b.id));
      });
    }



    function buildProgressionGraph(rawMatches) {
      const sorted = sortMatchesDeterministic(rawMatches);
      const nodes = sorted.map((m, i) => normalizeMatch(m, i));
      const byId = {};
      nodes.forEach(n => { byId[n.id] = n; });


      const entityState = {};
      const histories = {};
      const edges = [];
      const errors = [];

      function entityKey(k) {
        return String(k);
      }

      function isByeKey(k) {
        return String(k).includes('BYE');
      }





      nodes.forEach(n => {
        const realPlayers = n.playerIds.filter(k => !isByeKey(k));
        realPlayers.forEach(k => {
          const key = entityKey(k);
          if (!entityState[key]) entityState[key] = { losses: 0, lastMatchId: null, lastMatchRound: 0, lastMatchNumber: 0, lastResult: null };
          if (!histories[key]) histories[key] = [];

          const st = entityState[key];
          n.lossesBefore[key] = st.losses;

          let result = null;
          if (n.isCompleted) {
            result = (n.winnerKey && entityKey(n.winnerKey) === key) ? 'winner' : 'loser';
          } else if (n.isCancelled) {
            result = 'no_contest';
          }



          if (n.isBye) {

          } else if (n.isCancelled && !n.isPlacement) {
            st.losses += 1;
          } else if (n.isCompleted && result === 'loser' && !n.isPlacement) {
            st.losses += 1;
          }

          n.lossesAfter[key] = st.losses;
          n.eliminated[key] = false;
          n.survived[key] = !n.isCancelled && !(n.isCompleted && result === 'loser');
          n.entryType[key] = n.isBye ? 'bye' : 'competitive';




          if (st.lastMatchId) {
            edges.push({
              fromMatchId: st.lastMatchId,
              toMatchId: n.id,
              entityId: key,
              result: st.lastResult
            });
          }



          histories[key].push({
            matchId: n.id,
            matchNumber: n.matchNumber,
            round: n.round,
            result,
            isBye: n.isBye,
            isPlacement: n.isPlacement
          });


          st.lastMatchId = n.id;
          st.lastMatchRound = n.round;
          st.lastMatchNumber = n.matchNumber;
          st.lastResult = result;
        });
      });


      const seen = new Set();
      const validEdges = [];
      edges.forEach(e => {
        if (e.fromMatchId === e.toMatchId) {
          errors.push(`[BracketGraph] Invalid progression: Match ${e.fromMatchId} → itself (Player ${e.entityId})`);
          return;
        }
        const from = byId[e.fromMatchId];
        const to = byId[e.toMatchId];
        if (!from || !to) {
          errors.push(`[BracketGraph] Suspicious edge: ${e.fromMatchId} → ${e.toMatchId} (Player ${e.entityId}) — missing node`);
          return;
        }
        if (!from.playerIds.some(p => entityKey(p) === e.entityId)) {
          errors.push(`[BracketGraph] Suspicious edge: Match ${e.fromMatchId} → Match ${e.toMatchId} (Player ${e.entityId}) — Match ${e.fromMatchId} does not contain ${e.entityId}.`);
          return;
        }
        if (!to.playerIds.some(p => entityKey(p) === e.entityId)) {
          errors.push(`[BracketGraph] Suspicious edge: Match ${e.fromMatchId} → Match ${e.toMatchId} (Player ${e.entityId}) — Match ${e.toMatchId} does not contain ${e.entityId}.`);
          return;
        }

        const fromTs = from.created_at || from.updated_at || 0;
        const toTs = to.created_at || to.updated_at || 0;
        if (fromTs && toTs && fromTs > toTs) {
          errors.push(`[BracketGraph] Edge points backward in time: Match ${e.fromMatchId} → Match ${e.toMatchId} (Player ${e.entityId})`);
          return;
        }
        const dedupeKey = `${e.fromMatchId}|${e.toMatchId}|${e.entityId}`;
        if (seen.has(dedupeKey)) {
          errors.push(`[BracketGraph] Duplicate progression edge: Match ${e.fromMatchId} → Match ${e.toMatchId} (Player ${e.entityId})`);
          return;
        }
        seen.add(dedupeKey);
        validEdges.push(e);
      });

      return { nodes, edges: validEdges, histories, errors, byId };
    }


    function assignGraphDepth(nodes, edges) {
      const byId = {};
      nodes.forEach(n => { byId[n.id] = n; });
      const depth = {};
      const children = {};
      edges.forEach(e => {
        if (!children[e.fromMatchId]) children[e.fromMatchId] = [];
        children[e.fromMatchId].push(e.toMatchId);
      });



      nodes.forEach(n => { depth[n.id] = 0; });
      let changed = true;
      let guard = 0;
      while (changed && guard < nodes.length + 5) {
        changed = false;
        guard++;
        edges.forEach(e => {
          const d = depth[e.fromMatchId] + 1;
          if (d > depth[e.toMatchId]) {
            depth[e.toMatchId] = d;
            changed = true;
          }
        });
      }




      const columns = {};
      nodes.forEach(n => {
        const d = depth[n.id] || 0;
        if (!columns[d]) columns[d] = [];
        columns[d].push(n);
      });

      Object.keys(columns).forEach(d => {
        columns[d].sort((a, b) => (a.round - b.round) || (a.matchNumber - b.matchNumber) || String(a.id).localeCompare(String(b.id)));
      });
      return { depth, columns };
    }


    function getPlacementPosition(m) {
      const mm = String(m.id || '').match(/_place(\d+)$/);
      return mm ? parseInt(mm[1], 10) : 3;
    }





    const TOUR_EMPTY_ICONS = {
      swords: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/>',
      scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
      users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
      trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>'
    };

    function tourEmptyHtml(icon, text, compact) {
      const inner = TOUR_EMPTY_ICONS[icon] || TOUR_EMPTY_ICONS.trophy;
      return `<div class="tour-empty${compact ? ' tour-empty-compact' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg><span>${text}</span></div>`;
    }

    function buildLivesHtml(p, n) {
      if (!_maxLives || _maxLives < 1) return '';
      const losses = (n.isCompleted || n.isCancelled)
        ? (n.lossesAfter[p.key] ?? (n.lossesBefore[p.key] ?? 0))
        : (n.lossesBefore[p.key] ?? 0);
      const used = Math.max(0, Math.min(Math.round(losses || 0), _maxLives));
      const left = _maxLives - used;
      let html = `<span class="lives-hearts" role="img" aria-label="${left} of ${_maxLives} lives remaining" title="${left} life${left === 1 ? '' : 's'} remaining">`;
      for (let i = 0; i < left; i++) html += `<span class="life-heart">♥</span>`;
      for (let i = 0; i < used; i++) html += `<span class="life-heart heart-broken">♥</span>`;
      html += `</span>`;
      return html;
    }


    function buildMatchCardHtml(n, maxRound, graphDepth) {
      const m = n;
      const isDone = m.isCompleted;
      const isCancelled = m.isCancelled;
      const isBye = m.isBye;
      const isFinalRound = m.round === maxRound;

      let isCooldown = m.cooldownUntil && m.cooldownUntil > Date.now();
      let statusText = isCancelled ? 'No Contest' : (isDone ? 'Completed' : (isBye ? 'Auto-Advance' : 'In Progress'));
      let statusCls  = isCancelled ? 'progress' : (isDone ? 'done' : (isBye ? 'bye' : 'progress'));

      if (isCooldown && !isDone && !isCancelled && !isBye) {
        const remMs = m.cooldownUntil - Date.now();
        const remMin = Math.floor(remMs / 60000);
        const remSec = Math.floor((remMs % 60000) / 1000);
        statusText = `Break (${remMin}:${String(remSec).padStart(2,'0')})`;
        statusCls = 'progress';
      }

      let cardExtraCls = isDone ? 'completed' : '';
      if (isFinalRound && m.winnerKey && isDone) cardExtraCls += ' final-winner';

      const cdAttr = (isCooldown && !isDone && !isCancelled && !isBye) ? `data-cooldown-until="${m.cooldownUntil}"` : '';
      const isPlacement = m.isPlacement;
      if (isPlacement) cardExtraCls += ' placement-card';
      const placePos = isPlacement ? getPlacementPosition(m) : null;
      const typeTag = getMatchTypeTag(m, m.round, maxRound);
      const matchTitleText = isPlacement ? `#${placePos} Decider` : `Match #${m.matchNumber}`;
      const badgeStyle = isPlacement ? 'background:var(--ds-info-soft); color:var(--ds-info); border:1px solid var(--ds-info);' : '';
      const typeTagHtml = `<span style="font-size:12px; color:${typeTag.color}; background:${typeTag.bg}; border:1px solid ${typeTag.color}; border-radius:4px; padding:1px 6px; font-weight:600; letter-spacing:0.3px;">${typeTag.tag}</span>`;

      let html = `
        <div class="match-card ${cardExtraCls}" data-match-id="${esc(m.id)}" data-graph-depth="${graphDepth}" style="position:absolute; left:0; width:100%;">
          <div class="match-card-header">
            <div style="display:flex; flex-direction:column; gap:2px;">
              <span class="match-num-badge" style="${badgeStyle}">${matchTitleText}</span>
              ${typeTagHtml}
            </div>
            <span class="status-badge ${statusCls}" ${cdAttr}>${statusText}</span>
          </div>
          <div class="match-players">
      `;

      const players = m.players;
      players.forEach((p, pidx) => {
        const isWinner  = m.winnerKey && p.key === m.winnerKey;
        const isByeSlot = p.isBye;
        const isLoser   = (isDone || isCancelled) && m.winnerKey && !isWinner && !isByeSlot;

        let slotCls = '';
        let tagHtml = '';

        if (isCancelled)   { slotCls = 'loser-slot';  tagHtml = `<span class="player-tag tag-elim">No Contest</span>`; }
        else if (isWinner) { slotCls = 'winner-slot'; tagHtml = `<span class="player-tag tag-winner">Winner</span>`; }
        else if (isByeSlot){ slotCls = 'bye-slot';    tagHtml = `<span class="player-tag tag-bye">BYE</span>`; }
        else if (isLoser)  { slotCls = 'loser-slot';  tagHtml = `<span class="player-tag tag-elim">Out</span>`; }

        const heartsHtml = isByeSlot ? '' : buildLivesHtml(p, m);

        if (pidx > 0 && !isByeSlot) {
          html += `<div class="vs-divider">— VS —</div>`;
        }
        html += `
          <div class="player-slot ${slotCls}" data-entity-key="${esc(p.key)}">
            <span class="player-name">${esc(p.label)}</span>
            ${heartsHtml}
            ${tagHtml}
          </div>
        `;
      });
      html += `</div>`;

      if (isPlacement) {
        html += `<div class="placement-banner">Standings deadlock for #${placePos} — Winner takes #${placePos}, loser takes #${placePos + 1} · no lives consumed, no further matches</div>`;
      }


      const realPlayers = players.filter(p => !p.isBye);
      html += matchAdminRowHtml(m, realPlayers);

      html += `</div>`;
      return html;
    }

    function matchAdminRowHtml(m, realPlayers, idPrefix = '') {
      if (!canManageTournament || !realPlayers || realPlayers.length === 0) return '';
      const isDone = m.isCompleted;
      const isCancelled = m.isCancelled;
      const isBye = m.isBye;
      const isCooldown = m.cooldownUntil && m.cooldownUntil > Date.now();
      const pendingOp = _pendingOps[m.id];
      let rowHtml = '';
      if (pendingOp) {
        const pendingLabel = pendingOp.kind === 'reopen'
          ? 'Re-opening match for rematch...'
          : `Declaring ${esc(pendingOp.winnerLabel || 'winner')}...`;
        rowHtml += `
          <div class="declare-winner-row" style="background:var(--ds-accent-soft); border:1px dashed var(--ds-accent); justify-content:center;">
            <span style="display:flex; align-items:center; gap:8px; color:var(--ds-accent); font-weight:700; font-size:14px;">
              <span style="width:12px;height:12px;border:2px solid var(--ds-border);border-top-color:var(--ds-accent);border-radius:50%;display:inline-block;"></span>
              ${pendingLabel}
            </span>
          </div>
        `;
      } else if (!isDone && m.status !== 'cancelled' && !isBye) {
        const opts = realPlayers.map(p => `<option value="${esc(p.key)}">${esc(p.label)}</option>`).join('');
        rowHtml += `
          <div class="declare-winner-row" style="flex-wrap:wrap; gap:6px;">
            <select class="winner-select" id="winner-sel-${esc(idPrefix)}${esc(m.id)}">${opts}</select>
            <button type="button" class="btn-confirm-winner btn-declare-winner" data-mid="${esc(m.id)}">Declare winner</button>
            ${isCooldown ? `<button type="button" class="btn-skip-cooldown" data-mid="${esc(m.id)}" style="background:var(--ds-accent-soft); color:var(--ds-accent); border:1px solid var(--ds-accent); min-height:44px; padding:6px 10px; border-radius:var(--ds-r-control); font-weight:700; cursor:pointer; font-size:12px; white-space:nowrap;" title="Skip mandatory preparation break">Skip cooldown</button>` : ''}
            <button type="button" class="btn-no-contest" data-mid="${esc(m.id)}" style="background:var(--ds-danger-soft); color:var(--ds-danger); border:1px solid var(--ds-danger); min-height:44px; padding:6px 10px; border-radius:var(--ds-r-control); font-weight:700; cursor:pointer; font-size:12px; white-space:nowrap;" title="Both players unavailable — cancel match">No Contest</button>
          </div>
        `;
      } else if ((isDone || m.status === 'cancelled') && !isBye) {
        rowHtml += `
          <div class="declare-winner-row" style="background:var(--ds-surface); border-top:1px dashed var(--ds-border); justify-content:center;">
            <button type="button" class="btn-reopen-match" data-mid="${esc(m.id)}" style="background:var(--ds-info-soft); color:var(--ds-info); border:1px solid var(--ds-info); min-height:44px; padding:6px 14px; border-radius:var(--ds-r-control); font-weight:700; cursor:pointer; font-size:14px; white-space:nowrap; width:100%;" title="Reset match to pending for rematch">Re-open Match</button>
          </div>
        `;
      }
      return rowHtml;
    }


    const TOURNAMENT_TABS = ['bracket-map', 'rounds', 'players', 'standings', 'rules'];
    let _roundsFilter = null;

    function desiredTabFromLocation() {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      return TOURNAMENT_TABS.includes(tab) ? tab : 'bracket-map';
    }

    // Match pages stay hidden until the start time passes or a result exists.
    const MATCH_TABS = ['bracket-map', 'rounds', 'standings'];
    let _tournamentStarted = true;

    function applyStartGate(event, matches) {
      const start = event.start_time ? new Date(event.start_time).getTime() : NaN;
      _tournamentStarted = String(event.status || '').toLowerCase() === 'completed'
        || start <= Date.now()
        || (matches || []).some(m => m.status === 'completed');
      document.querySelectorAll('.tournament-tabs [data-tab]').forEach(btn => {
        btn.hidden = !_tournamentStarted && MATCH_TABS.includes(btn.dataset.tab);
      });
      const open = document.querySelector('[data-tab-panel]:not([hidden])');
      const wanted = desiredTabFromLocation();
      if (!_tournamentStarted) {
        if (open && MATCH_TABS.includes(open.dataset.tabPanel)) activateTournamentTab('players', { push: false });
      } else if (_isFirstLoad) {
        activateTournamentTab(wanted, { push: false });
      }
    }

    function activateTournamentTab(tab, opts = {}) {
      let target = TOURNAMENT_TABS.includes(tab) ? tab : 'bracket-map';
      if (!_tournamentStarted && MATCH_TABS.includes(target)) target = 'players';
      document.querySelectorAll('[data-tab-panel]').forEach(panel => {
        panel.hidden = panel.dataset.tabPanel !== target;
      });
      document.querySelectorAll('.tournament-tabs [data-tab]').forEach(btn => {
        const isActive = btn.dataset.tab === target;
        btn.setAttribute('aria-selected', String(isActive));
        if (isActive && typeof btn.scrollIntoView === 'function') {
          btn.scrollIntoView({ inline: 'center', block: 'nearest' });
        }
      });
      if (target === 'rounds') renderRounds(_lastMatches);
      if (target === 'bracket-map' && typeof window.dispatchEvent === 'function') {
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      }
      if (opts.push !== false) {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', target);
        try { window.history.replaceState(null, '', url.pathname + url.search + url.hash); } catch (_) {}
      }
      if (target === 'rules') {
        const panel = document.querySelector('[data-tab-panel="rules"]');
        if (panel && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ block: 'start' });
      }
    }

    function roundStatusFor(n) {
      let text = n.isCancelled ? 'No Contest' : (n.isCompleted ? 'Completed' : (n.isBye ? 'Auto-advance' : 'In Progress'));
      let cls = n.isCancelled ? 'progress' : (n.isCompleted ? 'done' : (n.isBye ? 'bye' : 'progress'));
      if (n.cooldownUntil && n.cooldownUntil > Date.now() && !n.isCompleted && !n.isCancelled && !n.isBye) {
        const remMs = n.cooldownUntil - Date.now();
        const remMin = Math.floor(remMs / 60000);
        const remSec = Math.floor((remMs % 60000) / 1000);
        text = `Break ${remMin}:${String(remSec).padStart(2, '0')}`;
      }
      return { text, cls };
    }

    function roundMatchHtml(n) {
      const status = roundStatusFor(n);
      const title = n.isPlacement ? `#${getPlacementPosition(n)} Decider` : `Match #${n.matchNumber}`;
      const players = (n.players || []).map((p, idx) => {
        const isWinner = n.winnerKey && p.key === n.winnerKey;
        const isByeSlot = p.isBye;
        const isLoser = (n.isCompleted || n.isCancelled) && n.winnerKey && !isWinner && !isByeSlot;
        let slotCls = '';
        let tag = '';
        if (n.isCancelled) { slotCls = 'loser-slot'; tag = '<span class="player-tag tag-elim">No Contest</span>'; }
        else if (isWinner) { slotCls = 'winner-slot'; tag = '<span class="player-tag tag-winner">WIN</span>'; }
        else if (isByeSlot) { slotCls = 'bye-slot'; tag = '<span class="player-tag tag-bye">BYE</span>'; }
        else if (isLoser) { slotCls = 'loser-slot'; tag = '<span class="player-tag tag-elim">Out</span>'; }
        const hearts = isByeSlot ? '' : buildLivesHtml(p, n);
        return `${idx > 0 && !isByeSlot ? '<div class="vs-divider">— VS —</div>' : ''}
          <div class="player-slot ${slotCls}">
            <span class="player-name">${esc(p.label)}</span>
            ${hearts}
            ${tag}
          </div>`;
      }).join('');

      const realPlayers = (n.players || []).filter(p => !p.isBye);
      return `<article class="round-match" aria-label="${esc(title)}, ${esc(status.text)}">
        <div class="round-match-head"><b>${esc(title)}</b><span class="status-badge ${status.cls}">${esc(status.text)}</span></div>
        <div class="match-players">${players}</div>
        ${n.isCancelled ? '<div class="round-match-note">Recorded as No contest. The reason stays on the bracket.</div>' : ''}
        ${matchAdminRowHtml(n, realPlayers, 'rounds-')}
      </article>`;
    }

    function renderRounds(matches) {
      const tabsEl = document.getElementById('rounds-tabs');
      const listEl = document.getElementById('rounds-list');
      if (!tabsEl || !listEl) return;

      if (!matches || matches.length === 0) {
        tabsEl.innerHTML = '';
        listEl.innerHTML = tourEmptyHtml('swords', 'No matches generated yet. The organiser generates the bracket after check-in.');
        return;
      }

      const graph = buildProgressionGraph(matches);
      const nodes = graph.nodes || [];
      const rounds = [...new Set(nodes.map(n => n.round || 1))].sort((a, b) => a - b);
      if (!rounds.includes(_roundsFilter)) {
        const live = nodes.find(n => !n.isCompleted && !n.isCancelled && !n.isBye);
        _roundsFilter = live ? (live.round || 1) : rounds[rounds.length - 1];
      }
      const roundNodes = nodes.filter(n => (n.round || 1) === _roundsFilter);

      tabsEl.innerHTML = rounds.map(r => {
        const count = nodes.filter(n => (n.round || 1) === r).length;
        return `<button type="button" role="tab" data-round="${r}" aria-selected="${r === _roundsFilter}">Round ${r} (${count})</button>`;
      }).join('');

      listEl.innerHTML = roundNodes
        .slice()
        .sort((a, b) => (a.matchNumber || 0) - (b.matchNumber || 0) || String(a.id).localeCompare(String(b.id)))
        .map(n => roundMatchHtml(n))
        .join('') || tourEmptyHtml('swords', 'No matches in this round yet.');

      tabsEl.querySelectorAll('[data-round]').forEach(btn => {
        if (btn.getAttribute('aria-selected') === 'true' && typeof btn.scrollIntoView === 'function') {
          btn.scrollIntoView({ inline: 'center', block: 'nearest' });
        }
        btn.addEventListener('click', () => {
          _roundsFilter = parseInt(btn.dataset.round, 10) || 1;
          renderRounds(_lastMatches);
        });
      });
    }

    function renderBracket(matches) {
      const container = document.getElementById('matches-bracket');
      const controlsBar = document.getElementById('bracket-controls-bar');
      const svgLayer = document.getElementById('bracket-svg-layer');
      const viewport = document.getElementById('bracket-viewport');

      if (!matches || matches.length === 0) {
        if (controlsBar) controlsBar.style.display = 'none';
        if (svgLayer) svgLayer.innerHTML = '';
        container.innerHTML = tourEmptyHtml('swords', 'No matches generated yet.');
        return;
      }

      if (controlsBar) controlsBar.style.display = 'flex';
      initPanZoomListeners();



      if (window.innerWidth <= 768 && viewport && !viewport.dataset.mobileFit) {
        viewport.dataset.mobileFit = '1';
        requestAnimationFrame(() => {
          const cnv = document.getElementById('bracket-canvas');
          if (!cnv) return;
          const vWidth = viewport.clientWidth - 48;
          const vHeight = viewport.clientHeight - 48;
          const cWidth = cnv.scrollWidth || 1000;
          const cHeight = cnv.scrollHeight || 600;
          applyZoom(Math.min(vWidth / cWidth, vHeight / cHeight, 1.0));
          viewport.scrollLeft = 0;
          viewport.scrollTop = 0;
        });
      }



      const anchor = { colDepth: null, relX: 0, top: 0 };
      if (viewport && (viewport.scrollLeft > 1 || viewport.scrollTop > 1)) {
        anchor.top = viewport.scrollTop;
        const canvas = document.getElementById('bracket-canvas');
        const zoom = _zoomScale || 1;
        if (canvas) {
          const canvasLeft = canvas.getBoundingClientRect().left;
          let lastCol = null;
          document.querySelectorAll('.bracket-round').forEach(col => {
            const colEl = col.querySelector('.bracket-matches-col');
            if (!colEl) return;
            const d = parseInt((colEl.id || '').replace('graph-col-', ''), 10);
            if (isNaN(d)) return;
            const colLeftUnscaled = (col.getBoundingClientRect().left - canvasLeft) / zoom;
            if (colLeftUnscaled <= viewport.scrollLeft + 40) {
              lastCol = { depth: d, left: colLeftUnscaled };
            }
          });
          if (lastCol) {
            anchor.colDepth = lastCol.depth;
            anchor.relX = viewport.scrollLeft - lastCol.left;
          }
        }
      }


      const { nodes, edges, histories, errors, byId } = buildProgressionGraph(matches);


      const { depth, columns } = assignGraphDepth(nodes, edges);



      _bracketMeta = detectFinalAndReset(nodes, edges, byId, depth);

      const maxRound = Math.max(...nodes.map(n => n.round || 1));
      const CARD_WIDTH = 270;
      const HORIZONTAL_GAP = 90;
      const HEADER_OFFSET = 42;
      const MIN_VERTICAL_GAP = 36;

      const depthKeys = Object.keys(columns).map(Number).sort((a, b) => a - b);


      let html = '';
      depthKeys.forEach((d, dIdx) => {
        const colNodes = columns[d];


        const labelNode = colNodes.find(n => !n.isPlacement) || colNodes[0];
        const labelInfo = getRoundLabel(labelNode.round, maxRound, colNodes.length, colNodes);
        html += `<div class="bracket-round">`;
        html += `<div class="round-label ${labelInfo.cls}">${labelInfo.text}</div>`;
        html += `<div class="bracket-matches-col" id="graph-col-${d}" style="position:relative; width:100%;">`;
        colNodes.forEach(n => {
          html += buildMatchCardHtml(n, maxRound, d);
        });
        html += `</div>`;
        html += `</div>`;
      });

      container.innerHTML = html;
      startLiveCooldownTicking();


      requestAnimationFrame(() => {
        const cardEls = {};
        const cardHeight = {};

        depthKeys.forEach(d => {
          const colEl = document.getElementById(`graph-col-${d}`);
          if (!colEl) return;
          const cards = colEl.querySelectorAll('.match-card');
          cards.forEach(card => {
            const mid = card.dataset.matchId;
            cardEls[mid] = card;
            cardHeight[mid] = card.offsetHeight;
          });
        });




        const desiredCenter = {};
        nodes.forEach(n => { desiredCenter[n.id] = null; });
        const assignedY = {};
        const assignedCenter = {};

        depthKeys.forEach(d => {
          const colNodes = columns[d];

          colNodes.forEach(n => {
            const parents = edges.filter(e => e.toMatchId === n.id);
            if (parents.length === 0) {
              desiredCenter[n.id] = null;
            } else {
              const parentCenters = parents
                .map(e => assignedCenter[e.fromMatchId])
                .filter(v => v !== undefined && v !== null);
              if (parentCenters.length > 0) {
                desiredCenter[n.id] = parentCenters.reduce((a, b) => a + b, 0) / parentCenters.length;
              }
            }
          });


          const ordered = colNodes.slice().sort((a, b) => {
            if (a.isPlacement && !b.isPlacement) return 1;
            if (!a.isPlacement && b.isPlacement) return -1;
            const ca = desiredCenter[a.id] ?? 0;
            const cb = desiredCenter[b.id] ?? 0;
            return ca - cb;
          });

          let prevBottom = 0;
          ordered.forEach((n, idx) => {
            const h = cardHeight[n.id] || 100;
            let gap = MIN_VERTICAL_GAP;
            if (n.isPlacement && idx > 0 && !ordered[idx - 1].isPlacement) {
              gap = MIN_VERTICAL_GAP + 32;
            }
            let top;
            if (desiredCenter[n.id] !== null && desiredCenter[n.id] !== undefined) {
              top = desiredCenter[n.id] - h / 2;
            } else {
              top = prevBottom + gap;
            }
            if (top < prevBottom + gap) {
              top = prevBottom + gap;
            }
            top = Math.max(0, top);
            assignedY[n.id] = top;
            assignedCenter[n.id] = top + h / 2;
            prevBottom = top + h;
          });
        });


        nodes.forEach(n => {
          const card = cardEls[n.id];
          if (!card) return;
          const top = assignedY[n.id] ?? 0;
          card.style.top = top + 'px';
        });


        let maxOverallHeight = 0;
        depthKeys.forEach(d => {
          const colEl = document.getElementById(`graph-col-${d}`);
          if (!colEl) return;
          let colMax = 0;
          columns[d].forEach(n => {
            const bottom = (assignedY[n.id] || 0) + (cardHeight[n.id] || 0) + 40;
            if (bottom > colMax) colMax = bottom;
          });
          colEl.style.height = colMax + 'px';
          if (colMax > maxOverallHeight) maxOverallHeight = colMax;
        });


        const colLeft = {};
        depthKeys.forEach((d, dIdx) => {
          colLeft[d] = dIdx * (CARD_WIDTH + HORIZONTAL_GAP) + 32;
        });


        if (svgLayer) {
          let svgHtml = '';

          edges.forEach(e => {
            const from = byId[e.fromMatchId];
            const to = byId[e.toMatchId];
            if (!from || !to) return;
            const fromDepth = depth[from.id] ?? 0;
            const toDepth = depth[to.id] ?? 0;
            if (toDepth <= fromDepth) return;

            const fromCard = cardEls[from.id];
            const toCard = cardEls[to.id];
            if (!fromCard || !toCard) return;

            const fromY = assignedCenter[from.id];
            const toY = assignedCenter[to.id];
            if (fromY === undefined || toY === undefined) return;

            const fromX = colLeft[fromDepth] + CARD_WIDTH;
            const toX = colLeft[toDepth];
            const midX = (fromX + toX) / 2;


            const isWinnerEdge = e.result === 'winner';
            const stroke = isWinnerEdge ? 'var(--ds-success)' : 'var(--ds-border-control)';
            const width = isWinnerEdge ? '3' : '2';


            svgHtml += `<path d="M ${fromX} ${fromY} H ${midX} V ${toY} H ${toX}" fill="none" style="stroke:${stroke}" stroke-width="${width}" stroke-linecap="round" data-edge-from="${esc(from.id)}" data-edge-to="${esc(to.id)}" data-edge-entity="${esc(e.entityId)}"/>`;
          });

          const totalWidth = depthKeys.length * CARD_WIDTH + (depthKeys.length - 1) * HORIZONTAL_GAP + 64;
          svgLayer.setAttribute('width', totalWidth);
          svgLayer.setAttribute('height', maxOverallHeight + HEADER_OFFSET);
          svgLayer.innerHTML = svgHtml;
        }


        setupProgressionHighlight(edges, byId, depth, cardEls, assignedCenter, colLeft, CARD_WIDTH, HORIZONTAL_GAP);



        if (viewport && anchor.colDepth !== null) {
          const newIdx = depthKeys.indexOf(anchor.colDepth);
          if (newIdx >= 0) {
            const newColLeft = newIdx * (CARD_WIDTH + HORIZONTAL_GAP) + 32;
            viewport.scrollLeft = Math.max(0, newColLeft + anchor.relX);
            viewport.scrollTop = anchor.top;
          }
        }
      });


      if (errors && errors.length > 0) {
        console.warn('[BracketGraph] Integrity validation found issues:');
        errors.forEach(e => console.warn(e));
      }
    }





    let _traceMode = false;
    let _pinnedEntityKey = null;

    function setTraceMode(on) {
      _traceMode = on;
      const toggleBtn = document.getElementById('btn-trace-toggle');
      if (toggleBtn) toggleBtn.classList.toggle('active', on);
      document.querySelectorAll('.player-slot[data-entity-key]').forEach(s => {
        s.style.cursor = on ? 'pointer' : '';
      });
      if (!on) {
        _pinnedEntityKey = null;
        window.clearProgressionHighlight();
      } else if (_pinnedEntityKey) {
        window.highlightEntityPath(_pinnedEntityKey);
      }
    }

    function setupProgressionHighlight(edges, byId, depth, cardEls, assignedCenter, colLeft, CARD_WIDTH, HORIZONTAL_GAP) {
      const svgLayer = document.getElementById('bracket-svg-layer');
      const allPaths = svgLayer ? svgLayer.querySelectorAll('path[data-edge-from]') : [];
      const allCards = document.querySelectorAll('.match-card');
      const viewport = document.getElementById('bracket-viewport');


      const entityPath = {};
      edges.forEach(e => {
        if (!entityPath[e.entityId]) entityPath[e.entityId] = [];
        if (!entityPath[e.entityId].includes(e.fromMatchId)) entityPath[e.entityId].push(e.fromMatchId);
        if (!entityPath[e.entityId].includes(e.toMatchId)) entityPath[e.entityId].push(e.toMatchId);
      });

      Object.keys(entityPath).forEach(k => {
        entityPath[k].sort((a, b) => (byId[a]?.matchNumber || 0) - (byId[b]?.matchNumber || 0));
      });

      function highlightEntity(entityKey) {
        const path = entityPath[entityKey] || [];
        const pathSet = new Set(path);


        allPaths.forEach(p => {
          const onPath = pathSet.has(p.dataset.edgeFrom) && pathSet.has(p.dataset.edgeTo) && p.dataset.edgeEntity === entityKey;
          p.style.opacity = onPath ? '1' : '0.12';
          p.style.stroke = onPath ? 'var(--ds-accent)' : p.style.stroke;
          p.style.strokeWidth = onPath ? '4' : p.style.strokeWidth;
        });


        allCards.forEach(c => {
          const mid = c.dataset.matchId;
          const onPath = pathSet.has(mid);
          c.style.opacity = onPath ? '1' : '0.25';
          c.style.boxShadow = onPath ? '0 0 0 2px var(--ds-accent)' : '';
        });
      }

      function clearHighlight() {
        allPaths.forEach(p => {
          p.style.opacity = '';
          p.style.stroke = '';
          p.style.strokeWidth = '';
        });
        allCards.forEach(c => {
          c.style.opacity = '';
          c.style.boxShadow = '';
        });
      }

      window.highlightEntityPath = highlightEntity;
      window.clearProgressionHighlight = clearHighlight;


      const toggleBtn = document.getElementById('btn-trace-toggle');
      if (toggleBtn && !toggleBtn.dataset.traceBound) {
        toggleBtn.dataset.traceBound = 'true';
        toggleBtn.addEventListener('click', () => setTraceMode(!_traceMode));
      }


      document.querySelectorAll('.player-slot[data-entity-key]').forEach(slot => {
        const key = slot.dataset.entityKey;
        if (!entityPath[key]) return;
        slot.addEventListener('mouseenter', () => {
          if (!_traceMode || _pinnedEntityKey) return;
          highlightEntity(key);
        });
        slot.addEventListener('mouseleave', () => {
          if (!_traceMode || _pinnedEntityKey) return;
          clearHighlight();
        });
        slot.addEventListener('click', (e) => {
          if (!_traceMode) return;
          if (_pinnedEntityKey === key) {
            _pinnedEntityKey = null;
            clearHighlight();
          } else {
            _pinnedEntityKey = key;
            highlightEntity(key);
          }
          e.stopPropagation();
        });
      });


      if (viewport && !viewport.dataset.traceBound) {
        viewport.dataset.traceBound = 'true';
        viewport.addEventListener('click', (e) => {
          if (!_traceMode || _pinnedEntityKey === null) return;
          if (!e.target.closest('.player-slot')) {
            _pinnedEntityKey = null;
            clearHighlight();
          }
        });
      }


      if (_traceMode && _pinnedEntityKey && entityPath[_pinnedEntityKey]) {
        highlightEntity(_pinnedEntityKey);
      }
    }


    function renderJudges(judges, judgeIds = []) {
      const el = document.getElementById('judges-grid');
      if (!judges || judges.length === 0) {
        el.innerHTML = tourEmptyHtml('scale', 'No judges assigned yet.', true);
        return;
      }
      el.innerHTML = judges.map((j, index) => {
        const rawId = typeof j === 'object' ? (j.user_id || '') : String(j);
        const resolved = (window.UserNamesCache && window.UserNamesCache[rawId]) || (typeof j === 'object' ? j.display : null);
        const label = resolved || (RegExp('^\\d{17,21}$').test(rawId) ? 'Judge' : rawId);
        const userId = judgeIds[index] || (typeof j === 'object' ? j.user_id : j);
        const removeBtn = canManageTournament ? `<button type="button" class="btn-remove-judge" data-jid="${esc(userId)}" style="background:none; border:none; color:var(--ds-danger); cursor:pointer; font-weight:700; margin-left:6px;" title="Remove Judge">&times;</button>` : '';
        return `<span class="pill judge">${esc(label)} ${removeBtn}</span>`;
      }).join('');
    }


    function render3v3RolePanel(data) {
      const container = document.getElementById('panel-3v3-roles-container');
      if (!container) return;

      if (!data.event || data.event.tournament_format !== '3v3') {
        container.style.display = 'none';
        return;
      }

      container.style.display = 'block';
      const participants = data.participants || [];
      const accepted = participants.filter(p => p.status === 'accepted' && (p.approval_status || 'approved') === 'approved');
      const dqListed = participants.filter(p => p.status === 'absent' && (p.approval_status || 'approved') === 'approved');
      const isFixedMode = data.event.team_mode === 'fixed';

      const healerCount = accepted.filter(p => p.is_healer === 1).length;
      const nonHealerCount = accepted.length - healerCount;
      const idealTeams = Math.floor(accepted.length / 3);

      const canManage = Boolean(data.canManage);

      container.innerHTML = `
        <div style="background:var(--ds-surface); border:1px solid var(--ds-border); border-radius:var(--ds-r-card); padding:20px; margin-bottom:24px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:16px;">
            <h3 style="margin:0; font-size:18px; color:var(--ds-text); display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              3v3 role confirmation and matchmaking
              <span style="background:var(--ds-accent-soft); color:var(--ds-accent); padding:2px 10px; border-radius:var(--ds-r-full); border:1px solid var(--ds-accent); font-size:12px; font-weight:700;">
                ${isFixedMode ? 'Fixed teams' : 'Random — redrawn each round'}
              </span>
            </h3>
            <div style="display:flex; gap:8px; flex-wrap:wrap; font-size:14px; font-weight:600;">
              <span style="background:var(--ds-accent-soft); color:var(--ds-accent); padding:4px 12px; border-radius:var(--ds-r-full); border:1px solid var(--ds-accent);">
                Healers: <span id="cnt-3v3-healers">${healerCount}</span>
              </span>
              <span style="background:var(--ds-info-soft); color:var(--ds-info); padding:4px 12px; border-radius:var(--ds-r-full); border:1px solid var(--ds-info);">
                Non-healers: <span id="cnt-3v3-nonhealers">${nonHealerCount}</span>
              </span>
              <span style="background:var(--ds-success-soft); color:var(--ds-success); padding:4px 12px; border-radius:var(--ds-r-full); border:1px solid var(--ds-success);">
                Checked in: ${accepted.length} (Ideal ${idealTeams} Teams)
              </span>
            </div>
          </div>

          <div style="overflow-x:auto; margin-bottom:16px;">
            <table style="width:100%; border-collapse:collapse; text-align:left; font-size:14px;">
              <thead>
                <tr style="border-bottom:2px solid var(--ds-border); color:var(--ds-text-muted);">
                  <th style="padding:10px 8px;">Check-In</th>
                  <th style="padding:10px 8px;">Competitor</th>
                  ${isFixedMode ? '<th style="padding:10px 8px;">Team name</th>' : ''}
                  <th style="padding:10px 8px;">Healer</th>
                  <th style="padding:10px 8px;">Actions</th>
                </tr>
              </thead>
              <tbody id="tbody-3v3-roles">
                ${accepted.map(p => `
                  <tr style="border-bottom:1px solid var(--ds-border);">
                    <td style="padding:10px 8px;">
                      <input type="checkbox" class="chk-3v3-checkin" data-user-id="${esc(p.user_id)}" ${p.checked_in !== 0 ? 'checked' : ''} ${!canManage ? 'disabled' : ''}>
                    </td>
                    <td style="padding:10px 8px; font-weight:600; color:var(--ds-text);">
                      ${esc(p.display || p.username)}
                    </td>
                    ${isFixedMode ? `
                    <td style="padding:10px 8px;">
                      <input type="text" class="inp-3v3-team" data-user-id="${esc(p.user_id)}" value="${esc(p.team_id || '')}" placeholder="Team name" maxlength="30" style="background:var(--ds-surface-raised); border:1px solid var(--ds-border-control); border-radius:var(--ds-r-control); padding:6px 8px; color:var(--ds-text); font-size:14px; width:130px;" ${!canManage ? 'disabled' : ''}>
                    </td>` : ''}
                    <td style="padding:10px 8px;">
                      <input type="checkbox" class="chk-3v3-healer" data-user-id="${esc(p.user_id)}" aria-label="Healer" title="Yes - Healer" ${p.is_healer === 1 ? 'checked' : ''} ${!canManage ? 'disabled' : ''}>
                    </td>
                    <td style="padding:10px 8px;">
                      ${canManage ? `<button type="button" class="btn btn-secondary btn-3v3-dq" data-user-id="${esc(p.user_id)}" style="min-height:44px; padding:4px 10px; font-size:12px;">Disqualify</button>` : '<span class="text-muted">—</span>'}
                    </td>
                  </tr>
                `).join('')}
                ${dqListed.map(p => `
                  <tr style="border-bottom:1px solid var(--ds-border); opacity:0.65;">
                    <td style="padding:10px 8px;">—</td>
                    <td style="padding:10px 8px; font-weight:600; color:var(--ds-text);">${esc(p.display || p.username)}</td>
                    ${isFixedMode ? `<td style="padding:10px 8px;">${esc(p.team_id || '')}</td>` : ''}
                    <td style="padding:10px 8px;">${p.is_healer === 1 ? 'Yes' : 'No'}</td>
                    <td style="padding:10px 8px;">
                      <span style="color:var(--ds-danger); font-weight:700;">Disqualified / Left</span>
                      ${canManage ? `<button type="button" class="btn btn-secondary btn-3v3-reinstate" data-user-id="${esc(p.user_id)}" style="margin-left:8px; min-height:44px; padding:4px 10px; font-size:12px;">Reinstate</button>` : ''}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          ${canManage ? `
            <div style="display:flex; gap:12px; flex-wrap:wrap; justify-content:flex-end;">
              <button id="btn-3v3-save-roles" class="btn btn-secondary" style="padding:8px 16px; font-weight:600;">
                Save roles
              </button>
              <button id="btn-3v3-generate-teams" class="btn btn-primary" style="padding:8px 18px; font-weight:700;">
                Generate 3v3 teams and matches
              </button>
            </div>
          ` : ''}

          ${(data.audit_logs && data.audit_logs.length > 0) ? `
            <details style="margin-top:16px; font-size:12px; color:var(--ds-text-muted);">
              <summary style="cursor:pointer; font-weight:600; padding:4px 0;">Role Change Audit Logs (${data.audit_logs.length})</summary>
              <div style="margin-top:8px; max-height:120px; overflow-y:auto; background:var(--ds-surface-raised); padding:8px 12px; border-radius:var(--ds-r-control); border:1px solid var(--ds-border);">
                ${data.audit_logs.map(log => {
                  const targetUser = (window.UserNamesCache && window.UserNamesCache[log.user_id]) || (RegExp('^\\d{17,21}$').test(String(log.user_id)) ? 'Fighter' : log.user_id);
                  return `<div>• [${new Date(log.changed_at).toLocaleTimeString()}] <b>${esc(log.changed_by)}</b> updated role for <b>${esc(targetUser)}</b>: ${esc(log.original_role)} → ${esc(log.final_role)}</div>`;
                }).join('')}
              </div>
            </details>
          ` : ''}
        </div>
      `;


      if (canManage) {
        const updateHealerCounts = () => {
          const checks = [...container.querySelectorAll('.chk-3v3-healer')];
          const healers = checks.filter(c => c.checked).length;
          const healerEl = document.getElementById('cnt-3v3-healers');
          const nonHealerEl = document.getElementById('cnt-3v3-nonhealers');
          if (healerEl) healerEl.textContent = String(healers);
          if (nonHealerEl) nonHealerEl.textContent = String(checks.length - healers);
        };
        container.querySelectorAll('.chk-3v3-healer').forEach(chk => chk.addEventListener('change', updateHealerCounts));

        document.getElementById('btn-3v3-save-roles')?.addEventListener('click', async () => {
          const updates = [];
          document.querySelectorAll('#tbody-3v3-roles tr').forEach(row => {
            const chkIn = row.querySelector('.chk-3v3-checkin');
            const chkH = row.querySelector('.chk-3v3-healer');
            if (chkIn && chkH) {
              const upd = {
                user_id: chkIn.dataset.userId,
                checked_in: chkIn.checked ? 1 : 0,
                is_healer: chkH.checked ? 1 : 0
              };
              const teamInput = row.querySelector('.inp-3v3-team');
              if (teamInput) upd.team_id = teamInput.value.trim() || null;
              updates.push(upd);
            }
          });

          const res = await apiFetch(`/api/tournament/${eventId}/3v3/confirm-roles`, {
            method: 'POST',
            body: JSON.stringify({ participants: updates })
          });
          const resData = await parseJsonResponse(res);
          if (res.ok && resData.success) {
            showToast('3v3 Roles & Check-in status saved');
            _lastMatchHash = '';
            loadTournamentData(false, true);
          } else {
            showToast('' + (resData.error || 'Failed to save roles'), 'error');
          }
        });

        async function setParticipantStatus(userId, status, checkedIn) {
          const rowUser = participants.find(p => String(p.user_id) === String(userId));
          const res = await apiFetch(`/api/tournament/${eventId}/3v3/confirm-roles`, {
            method: 'POST',
            body: JSON.stringify({ participants: [{ user_id: userId, status, checked_in: checkedIn, is_healer: rowUser?.is_healer === 1 ? 1 : 0, team_id: rowUser?.team_id || null }] })
          });
          const resData = await parseJsonResponse(res);
          if (res.ok && resData.success) {
            showToast(status === 'absent' ? 'Player disqualified' : 'Player reinstated');
            _lastMatchHash = '';
            loadTournamentData(false, true);
          } else {
            showToast('' + (resData.error || 'Failed to update player'), 'error');
          }
        }
        document.querySelectorAll('.btn-3v3-dq').forEach(btn => {
          btn.addEventListener('click', async () => {
            const ok = await tnDestructive({
              title: 'Disqualify this player?',
              bodyText: 'They are removed from future team generation and rounds. Already-generated matches stay — declare the opponent winner to forfeit them.',
              losses: ['Their place in future team generation and rounds'],
              confirmLabel: 'Disqualify'
            });
            if (!ok) return;
            setParticipantStatus(btn.dataset.userId, 'absent', 0);
          });
        });
        document.querySelectorAll('.btn-3v3-reinstate').forEach(btn => {
          btn.addEventListener('click', () => setParticipantStatus(btn.dataset.userId, 'accepted', 1));
        });

        document.getElementById('btn-3v3-generate-teams')?.addEventListener('click', async () => {
          await trigger3v3TeamGeneration(false);
        });
      }
    }

    async function trigger3v3TeamGeneration(force = false) {
      const res = await apiFetch(`/api/tournament/${eventId}/3v3/generate-teams`, {
        method: 'POST',
        body: JSON.stringify({ force })
      });
      const data = await parseJsonResponse(res);
      if (!res.ok) return showToast('' + (data.error || 'Failed to generate 3v3 teams'), 'error');

      if (data.preview_only && data.imbalance_warning) {
        show3v3ImbalanceModal(data.imbalance_warning);
      } else if (data.success) {
        showToast('3v3 Teams & Round 1 Matches generated');
        _lastMatchHash = '';
        loadTournamentData(false, true);
      }
    }

    function show3v3ImbalanceModal(warningText) {
      let modal = document.getElementById('modal-3v3-imbalance');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'modal-3v3-imbalance';
        modal.style.cssText = 'position:fixed; top:0; left:0; right:0; bottom:0; background:var(--ds-scrim); display:flex; align-items:center; justify-content:center; z-index:var(--ds-z-overlay); padding:20px;';
        document.body.appendChild(modal);
      }

      modal.innerHTML = `
        <div style="background:var(--ds-surface); border:1px solid var(--ds-danger); border-radius:var(--ds-r-card); padding:24px; max-width:500px; width:100%; box-shadow:var(--ds-shadow-2); color:var(--ds-text);">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
            <h3 style="margin-top:0; color:var(--ds-danger); display:flex; align-items:center; gap:8px;">
              Team setup needs attention
            </h3>
            <button type="button" id="btn-imbalance-close-x" class="modal-close" aria-label="Close" style="position:static; margin:-6px -6px 0 0;">&times;</button>
          </div>
          <div style="background:var(--ds-danger-soft); border-left:4px solid var(--ds-danger); padding:12px 16px; border-radius:var(--ds-r-control); margin:16px 0; font-size:14px; white-space:pre-line;">
            ${esc(warningText)}
          </div>
          <div style="display:flex; justify-content:flex-end; gap:12px; margin-top:20px; flex-wrap:wrap;">
            <button id="btn-imbalance-back" class="btn btn-secondary" style="padding:8px 16px;">
              Back to role audit
            </button>
            <button id="btn-imbalance-continue" class="btn btn-danger" style="padding:8px 18px; font-weight:700;">
              Continue and generate teams anyway
            </button>
          </div>
        </div>
      `;
      modal.style.display = 'flex';
      modal.onclick = (e) => { if (e.target === modal) modal.style.display = 'none'; };

      document.getElementById('btn-imbalance-close-x').onclick = () => {
        modal.style.display = 'none';
      };
      document.getElementById('btn-imbalance-back').onclick = () => {
        modal.style.display = 'none';
      };

      document.getElementById('btn-imbalance-continue').onclick = async () => {
        modal.style.display = 'none';
        await trigger3v3TeamGeneration(true);
      };
    }

    // ORG-1: role-only organizer tools sheet. Destructive actions use the
    // shared DS7 overlay and name exactly what is lost.
    let _lastTournamentData = null;

    function orgMatchPlayers(match) {
      const players = (match && match.players && match.players.length)
        ? match.players
        : ((match && match.player_ids) || []).map(k => ({ key: String(k), label: String(k) }));
      return players.filter(p => !String(p.key || p.label || '').includes('BYE'));
    }

    function orgMatchLabel(match) {
      const names = orgMatchPlayers(match).map(p => p.label || p.key).join(' vs ') || 'Match';
      return `Round ${match.round || 1} · Match #${match.match_number || '?'} · ${names}`;
    }

    async function orgPick(title, label, options) {
      if (!options.length) {
        showToast('Nothing is available to choose yet.', 'error');
        return null;
      }
      const { openOverlay } = await import('/js/overlay.js');
      const bodyHtml = `<div class="form-group"><label class="form-label" for="org-pick">${esc(label)}</label>
        <select id="org-pick" class="input">${options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></div>`;
      const handle = openOverlay({ title, bodyHtml, confirmLabel: 'Continue', cancelLabel: 'Cancel' });
      const ok = await handle.promise;
      if (!ok) return null;
      return handle.element.querySelector('#org-pick')?.value || null;
    }

    async function orgPost(tournamentPath, body, successMsg) {
      const res = await apiFetch(`/api/tournament/${eventId}${tournamentPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
      const data = await parseJsonResponse(res);
      if (res.ok && data.success) {
        showToast(successMsg);
        _lastMatchHash = '';
        loadTournamentData(false, true);
        return true;
      }
      showToast('' + (data.error || 'Action failed'), 'error');
      return false;
    }

    function orgActionLogHtml(data) {
      const actionLogs = (data && data.action_logs) || [];
      const roleLogs = (data && data.audit_logs) || [];
      if (!actionLogs.length && !roleLogs.length) return '';
      const byNewest = (timeKey) => (a, b) => {
        const diff = listTimeMs(b && b[timeKey]) - listTimeMs(a && a[timeKey]);
        if (diff) return diff;
        return String(b && b.id || '').localeCompare(String(a && a.id || ''));
      };
      const actionRows = actionLogs.slice().sort(byNewest('created_at')).map(log => `<div class="row-i"><div class="grow"><div class="t">${esc(new Date(log.created_at).toLocaleString())} · ${esc(log.actor_name || 'Organizer')}</div><div class="xs muted">${esc(log.detail || log.action)}</div></div></div>`).join('');
      const roleRows = roleLogs.slice().sort(byNewest('changed_at')).map(log => `<div class="row-i"><div class="grow"><div class="t">${esc(new Date(log.changed_at).toLocaleString())} · ${esc(log.changed_by)}</div><div class="xs muted">${esc(log.original_role)} → ${esc(log.final_role)}</div></div></div>`).join('');
      return `<details class="tn-details" style="margin-top:12px;"><summary>More: Audit log</summary><div class="list">${actionRows}${roleRows}</div></details>`;
    }

    async function openOrganizerJudges(parentClose, openOverlay, showDestructiveConfirm) {
      const data = _lastTournamentData || {};
      const listHtml = (data.judges || []).length
        ? data.judges.map((j, index) => `<div class="row-i"><div class="grow"><div class="t">${esc(j)}</div><div class="xs muted">Judge</div></div><button type="button" class="btn btn-ghost btn-sm" data-org-remove-judge="${esc(data.judge_ids?.[index] || j)}" data-judge-name="${esc(j)}" aria-label="Remove judge ${esc(j)}">Remove</button></div>`).join('')
        : '<p class="text-muted">No judges assigned yet.</p>';
      const handle = openOverlay({
        title: 'Judges',
        bodyHtml: `<p class="text-muted">Judges can declare winners, skip cooldowns and manage matches.</p>
          <div class="list" id="org-judge-list">${listHtml}</div>
          <div class="form-group"><label class="form-label" for="org-judge-id">Add judge by Discord ID</label>
          <input id="org-judge-id" class="input" inputmode="numeric" placeholder="e.g. 123456789012345678"></div>`,
        confirmLabel: 'Add judge',
        cancelLabel: 'Close',
        onConfirm: async () => {
          const input = handle.element.querySelector('#org-judge-id');
          const id = String(input?.value || '').replace(/[^0-9]/g, '');
          if (!id) return false;
          const ok = await orgPost('/judges', { targetUserId: id }, 'Judge added.');
          if (ok) { parentClose(); return true; }
          return false;
        }
      });
      handle.element.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-org-remove-judge]');
        if (!btn) return;
        const judgeId = btn.getAttribute('data-org-remove-judge');
        const ok = await showDestructiveConfirm({
          title: 'Remove this judge?',
          bodyText: `${btn.getAttribute('data-judge-name') || judgeId} loses access to declare winners, skip cooldowns and manage this tournament.`,
          losses: ['Their judge access on this tournament'],
          confirmLabel: 'Remove judge'
        });
        if (!ok) return;
        const res = await apiFetch(`/api/tournament/${eventId}/judges/${encodeURIComponent(judgeId)}`, { method: 'DELETE' });
        const data2 = await parseJsonResponse(res);
        if (res.ok && data2.success) {
          showToast('Judge removed.');
          handle.close(true);
          parentClose();
          _lastMatchHash = '';
          loadTournamentData(false, true);
        } else {
          showToast('' + (data2.error || 'Failed to remove judge'), 'error');
        }
      });
    }

    async function openOrganizerTools() {
      if (!canManageTournament) {
        showToast('Organizer tools are for organisers and judges only.', 'error');
        return;
      }
      if (!_lastTournamentData) await loadTournamentData(false, true);
      if (!_lastTournamentData) {
        showToast('Tournament data is not available yet.', 'error');
        return;
      }
      const { openOverlay, showOverlayConfirm, showDestructiveConfirm } = await import('/js/overlay.js');
      const data = _lastTournamentData || {};
      const matches = _lastMatches || [];
      const pending = matches.filter(m => m.status !== 'completed' && m.status !== 'cancelled');
      const completed = matches.filter(m => m.status === 'completed');
      const bodyHtml = `<p class="text-muted">Only organisers and judges see this sheet. Destructive actions name what is lost, and every action is written to the audit log.</p>
        <div style="display:grid; gap:8px;">
          ${data.canOpenEditor ? '<button type="button" class="btn btn-secondary block" data-org-tool="edit">Edit event</button>' : ''}
          <button type="button" class="btn btn-primary block" data-org-tool="generate">Generate matches</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="declare">Declare match winner</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="changewinner">Change winner</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="reopen">Re-open match</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="nocontest">No contest</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="restart">Restart tournament</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="skip">Skip cooldown</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="end">End tournament</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="judges">Judges</button>
          <button type="button" class="btn btn-secondary block" data-org-tool="role3">3v3 role confirm</button>
        </div>
        ${orgActionLogHtml(data)}`;
      const handle = openOverlay({ title: 'Organizer tools', bodyHtml, variant: 'sheet', size: 'lg' });
      const parentClose = () => handle.close(true);

      handle.element.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-org-tool]');
        if (!btn) return;
        const tool = btn.getAttribute('data-org-tool');

        if (tool === 'edit') {
          const guildId = _lastTournamentData?.event?.guild_id || _lastTournamentData?.event?.guildId;
          if (!guildId) {
            showToast('Could not determine this tournament server.', 'error');
            return;
          }
          parentClose();
          // The editor lives in the dashboard shell (its styles and app wiring are
          // not loaded on this standalone page). Open it in Manage > Events and come
          // back here when it closes; this page reloads fresh data on return.
          const params = new URLSearchParams({
            guild: String(guildId),
            edit: String(eventId),
            return: window.location.pathname,
          });
          try { localStorage.setItem('moonstomper_guild', String(guildId)); } catch { /* optional */ }
          window.location.assign('/guild-events?' + params.toString());
          return;
        }

        if (tool === 'generate') {
          const ok = await showOverlayConfirm({
            title: 'Generate matches?',
            bodyText: 'Creates the first round from checked-in teams. Existing matches are kept; BYEs are added for odd numbers.',
            confirmLabel: 'Generate matches'
          });
          if (ok && await orgPost('/generate-matches', {}, 'Matches generated.')) parentClose();
          return;
        }

        if (tool === 'declare') {
          const matchId = await orgPick('Declare match winner',
            'Match',
            pending.map(m => ({ value: m.id, label: orgMatchLabel(m) })));
          if (!matchId) return;
          const match = matches.find(m => String(m.id) === String(matchId));
          const winnerId = await orgPick('Declare match winner',
            'Winner',
            orgMatchPlayers(match).map(p => ({ value: p.key, label: p.label || p.key })));
          if (winnerId && await orgPost('/declare-winner', { matchId, winnerId }, 'Winner declared.')) parentClose();
          return;
        }

        if (tool === 'changewinner') {
          const matchId = await orgPick('Change winner',
            'Completed match',
            completed.map(m => ({ value: m.id, label: orgMatchLabel(m) })));
          if (!matchId) return;
          const match = matches.find(m => String(m.id) === String(matchId));
          const winnerId = await orgPick('Change winner',
            'New winner',
            orgMatchPlayers(match).map(p => ({ value: p.key, label: p.label || p.key })));
          if (!winnerId) return;
          const ok = await showDestructiveConfirm({
            title: 'Change this winner?',
            bodyText: 'The saved score and WIN tag move to the new winner, later rounds are cleared and the audit log records the change.',
            losses: ['The current match result', 'Any later-round matches built on it'],
            confirmLabel: 'Change winner'
          });
          if (ok && await orgPost('/reopen-match', { matchId, newWinnerId: winnerId }, 'Winner changed.')) parentClose();
          return;
        }

        if (tool === 'reopen') {
          const matchId = await orgPick('Re-open match',
            'Match',
            completed.map(m => ({ value: m.id, label: orgMatchLabel(m) })));
          if (!matchId) return;
          const ok = await showDestructiveConfirm({
            title: 'Re-open this match?',
            bodyText: 'Clears the score and WIN / Out tags for this match, discards every later round, and restores lives to before the match.',
            losses: ['This match result', 'Every later round and the podium'],
            confirmLabel: 'Re-open match'
          });
          if (ok && await orgPost('/reopen-match', { matchId }, 'Match re-opened.')) parentClose();
          return;
        }

        if (tool === 'nocontest') {
          const matchId = await orgPick('No contest',
            'Match',
            matches.filter(m => m.status !== 'cancelled').map(m => ({ value: m.id, label: orgMatchLabel(m) })));
          if (!matchId) return;
          const ok = await showDestructiveConfirm({
            title: 'Mark this match no contest?',
            bodyText: 'Marks the match as not played. Neither team gets a WIN, and the bracket advances without a result.',
            losses: ['A result for either team in this match'],
            confirmLabel: 'Mark no contest'
          });
          if (ok && await orgPost('/cancel-match', { matchId }, 'Match marked no contest.')) parentClose();
          return;
        }

        if (tool === 'restart') {
          const options = [{ value: 'all', label: 'Whole tournament (clear every match and the podium)' }]
            .concat((_availableRoundsList || [1]).map(r => ({ value: String(r), label: `From Round ${r}` })));
          const scope = await orgPick('Restart tournament', 'Restart from', options);
          if (!scope) return;
          const whole = scope === 'all';
          const ok = await showDestructiveConfirm({
            title: whole ? 'Restart the whole tournament?' : `Restart from Round ${scope}?`,
            bodyText: whole
              ? 'Wipes every match and returns the tournament to the blank pre-generation phase.'
              : `Resets match progress from Round ${scope} onwards and clears the podium.`,
            losses: whole
              ? ['Every generated match', 'All scores and results', 'The podium and champion']
              : [`Round ${scope} and later matches`, 'Their scores and results', 'The podium and champion'],
            confirmLabel: whole ? 'Restart whole tournament' : `Restart from Round ${scope}`
          });
          if (ok && await orgPost('/restart', { targetRound: whole ? 'all' : parseInt(scope, 10) }, 'Tournament restarted.')) parentClose();
          return;
        }

        if (tool === 'skip') {
          const options = matches
            .filter(m => m.cooldownUntil && m.cooldownUntil > Date.now())
            .map(m => ({ value: m.id, label: orgMatchLabel(m) }));
          if (!options.length) {
            showToast('No match is currently in a cooldown.', 'info');
            return;
          }
          const matchId = await orgPick('Skip cooldown', 'Match in cooldown', options);
          if (matchId && await orgPost('/skip-cooldown', { matchId }, 'Cooldown skipped.')) parentClose();
          return;
        }

        if (tool === 'end') {
          const unfinished = matches.filter(m => m.status !== 'completed' && m.status !== 'cancelled').length;
          const ok = await showDestructiveConfirm({
            title: 'End this tournament?',
            bodyText: 'Ending now locks the result. Unfinished matches are recorded as no contest and rewards use the current standings.',
            losses: [`${unfinished} unfinished match(es)`, 'The ability to generate new matches'],
            confirmLabel: 'End tournament'
          });
          if (ok && await orgPost('/end', {}, 'Tournament ended.')) parentClose();
          return;
        }

        if (tool === 'judges') {
          await openOrganizerJudges(parentClose, openOverlay, showDestructiveConfirm);
          return;
        }

        if (tool === 'role3') {
          parentClose();
          activateTournamentTab('players');
          const panel = document.getElementById('panel-3v3-roles-container');
          if (panel && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      });
    }

    function renderPlayers(players) {
      const el = document.getElementById('players-grid');
      const countEl = document.getElementById('player-count');
      const accepted = (players || []).filter(p => p.status === 'accepted');
      countEl.textContent = accepted.length;
      if (accepted.length === 0) {
        el.innerHTML = tourEmptyHtml('users', 'No competitors registered yet.', true);
        return;
      }
      el.innerHTML = accepted.map(p => `<span class="pill" title="Discord: ${esc(p.username)}${p.uid ? ` | UID: ${esc(p.uid)}` : ''}">${esc(p.display || p.username)}${p.uid ? ` <span style="opacity:.65">UID ${esc(p.uid)}</span>` : ''}</span>`).join('');
    }


    document.getElementById('btn-organizer-tools')?.addEventListener('click', () => {
      openOrganizerTools().catch(() => showToast('Could not open organizer tools.', 'error'));
    });

    async function checkWebCacheVersion() {
      try {
        const res = await fetch(`/api/system/version?_t=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Accept': 'application/json', 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Pragma': 'no-cache' }
        });
        if (!res.ok) return;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return;

        const data = await res.json();
        if (data && data.version && (typeof data.version === 'number' || typeof data.version === 'string')) {
          const serverVer = String(data.version);
          if (!serverVer || serverVer === 'undefined' || serverVer === 'null') return;

          const localVer = localStorage.getItem('app_cache_version');
          if (!localVer) {
            localStorage.setItem('app_cache_version', serverVer);
            return;
          }

          if (localVer !== 'undefined' && localVer !== 'null' && localVer !== serverVer) {
            localStorage.setItem('app_cache_version', serverVer);
            // Viewers get the new version at once. An organizer may be in the
            // middle of roles, teams or a dialog, so they choose the moment.
            if (canManageTournament && !document.hidden) showToast('MoonStomper was updated. Save your changes, then reload this page.');
            else location.reload();
            return;
          }
          localStorage.setItem('app_cache_version', serverVer);
        }
      } catch (_) {}
    }
    checkWebCacheVersion();
    setInterval(() => { if (!document.hidden) checkWebCacheVersion(); }, 45000);


    document.addEventListener('click', async (e) => {
      if (!e.target) return;


      if (e.target.classList.contains('btn-remove-judge')) {
        const jId = e.target.dataset.jid;
        const ok = await tnDestructive({
          title: 'Remove this judge?',
          bodyText: 'They lose access to declare winners, skip cooldowns and manage this tournament.',
          losses: ['Their judge access on this tournament'],
          confirmLabel: 'Remove judge'
        });
        if (!ok) return;
        const res = await apiFetch(`/api/tournament/${eventId}/judges/${encodeURIComponent(jId)}`, { method: 'DELETE' });
        const data = await parseJsonResponse(res);
        if (res.ok && data.success) {
          _lastMatchHash = '';
          loadTournamentData(false, true);
        } else {
          showToast('' + (data.error || 'Failed to remove judge'), 'error');
        }
      }


      if (e.target.classList.contains('btn-declare-winner')) {
        const matchId = e.target.dataset.mid;
        const card = e.target.closest('.match-card, .round-match');
        const sel = (card && card.querySelector('.winner-select'))
          || document.getElementById(`winner-sel-${matchId}`)
          || document.getElementById(`winner-sel-rounds-${matchId}`);
        if (!sel || !sel.value) return showToast('Select a winner first.', 'error');
        if (_pendingOps[matchId]) return;
        const winnerId = sel.value;


        const winnerLabel = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : winnerId;
        _pendingOps[matchId] = { kind: 'winner', winnerId, winnerLabel };
        renderBracket(_lastMatches);

        try {
          const res = await apiFetch(`/api/tournament/${eventId}/declare-winner`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ matchId, winnerId })
          });
          const data = await parseJsonResponse(res);
          if (res.ok && data.success) {
            _lastMatchHash = '';
            loadTournamentData(false, true);
          } else {
            delete _pendingOps[matchId];
            _lastMatchHash = '';
            renderBracket(_lastMatches);
            showToast(`${data.error || 'Failed to declare winner'}`);
          }
        } catch (err) {
          delete _pendingOps[matchId];
          _lastMatchHash = '';
          renderBracket(_lastMatches);
          showToast('Couldn\'t save the result. Bracket restored to the latest server state.');
        }
      }


      if (e.target.classList.contains('btn-skip-cooldown')) {
        const matchId = e.target.dataset.mid;
        const res = await apiFetch(`/api/tournament/${eventId}/skip-cooldown`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matchId })
        });
        const data = await parseJsonResponse(res);
        if (res.ok && data.success) {
          showToast('Cooldown skipped for match');
          _lastMatchHash = '';
          loadTournamentData(false, true);
        } else {
          showToast('' + (data.error || 'Failed to skip cooldown'), 'error');
        }
      }


      if (e.target.classList.contains('btn-reopen-match')) {
        const matchId = e.target.dataset.mid;
        const ok = await tnDestructive({
          title: 'Re-open this match?',
          bodyText: 'Winner status will be cleared and subsequent rounds reset.',
          losses: ['This match result', 'Every later round and the podium'],
          confirmLabel: 'Re-open match'
        });
        if (!ok) return;
        if (_pendingOps[matchId]) return;


        _pendingOps[matchId] = { kind: 'reopen' };
        renderBracket(_lastMatches);

        try {
          const res = await apiFetch(`/api/tournament/${eventId}/reopen-match`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ matchId, newWinnerId: null })
          });
          const data = await parseJsonResponse(res);
          if (res.ok && data.success) {
            _lastMatchHash = '';
            loadTournamentData(false, true);
          } else {
            delete _pendingOps[matchId];
            _lastMatchHash = '';
            renderBracket(_lastMatches);
            showToast(`${data.error || 'Failed to re-open match'}`);
          }
        } catch (err) {
          delete _pendingOps[matchId];
          _lastMatchHash = '';
          renderBracket(_lastMatches);
          showToast('Couldn\'t re-open the match. Bracket restored to the latest server state.');
        }
      }


      if (e.target.classList.contains('btn-no-contest')) {
        const matchId = e.target.dataset.mid;
        const ok = await tnDestructive({
          title: 'Mark this match as No Contest?',
          bodyText: 'Both players will be eliminated from the tournament.',
          losses: ['A result for either player in this match'],
          confirmLabel: 'Mark no contest'
        });
        if (!ok) return;
        const res = await apiFetch(`/api/tournament/${eventId}/cancel-match`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matchId })
        });
        const data = await parseJsonResponse(res);
        if (res.ok && data.success) {
          _lastMatchHash = '';
          loadTournamentData(false, true);
        } else {
          showToast('' + (data.error || 'Failed to cancel match'), 'error');
        }
      }
    });


    let _lastMatchHash = '';
    let _pollInterval = null;
    let _isFirstLoad = true;
    let _tournamentNotFound = false;
    let _availableRoundsList = [];



    const _pendingOps = {};
    let _lastMatches = [];


    function fullDataFingerprint(data) {
      if (!data) return '';
      const matchStr = (data.matches || []).map(m => `${m.id}:${m.status}:${m.winner?.key || m.winner_id || ''}`).join('|');
      const judgeStr = (data.judges || []).join(',');
      const participantStr = (data.participants || []).map(p => `${p.user_id}:${p.status}:${p.ign}:${p.username}`).join(',');
      const podiumStr = JSON.stringify(data.event?.podium || {});
      const eventStatus = data.event?.status || '';
      return `${eventStatus}#${matchStr}#${judgeStr}#${participantStr}#${podiumStr}`;
    }

    function showReconnectingBanner(msg = 'Web server is restarting... Reconnecting automatically...') {
      let banner = document.getElementById('reconnecting-banner');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'reconnecting-banner';
        banner.style.cssText = 'background: var(--ds-warning-soft); color: var(--ds-text); border: 1px solid var(--ds-warning); padding: 10px 16px; border-radius: var(--ds-r-control); margin-bottom: 16px; text-align: center; font-weight: 600; font-size: 14px; display: flex; align-items: center; justify-content: center; gap: 8px;';
        const container = document.querySelector('.container');
        if (container) container.prepend(banner);
      }
      banner.innerHTML = esc(msg);
    }

    function hideReconnectingBanner() {
      const banner = document.getElementById('reconnecting-banner');
      if (banner) banner.remove();
    }

    async function loadTournamentData(silent = false, skipToast = false) {
      if (_tournamentNotFound) return;
      try {
        const res = await apiFetch(`/api/tournament/${eventId}`);
        const data = await parseJsonResponse(res);

        if (res.status === 404) {
          _tournamentNotFound = true;
          if (_pollInterval) {
            clearInterval(_pollInterval);
            _pollInterval = null;
          }
          if (_cooldownTickerInterval) {
            clearInterval(_cooldownTickerInterval);
            _cooldownTickerInterval = null;
          }
          hideReconnectingBanner();
          // Nothing below the message applies to a tournament that does not exist.
          document.querySelectorAll('#tourney-header ~ *').forEach((node) => {
            if (!node.matches('script, dialog, .tournament-shell-mobile')) node.hidden = true;
          });
          const headerEl = document.getElementById('tourney-header');
          if (headerEl) {
            headerEl.innerHTML = `
              <div role="alert" style="padding:32px 20px; text-align:center;">
                <h1 style="justify-content:center; font-size:24px; margin-bottom:8px;">This tournament was not found</h1>
                <p style="color:var(--ds-text-muted); font-size:14px; margin:0 0 16px;">It may have been deleted or the link is outdated.</p>
                <a href="/tournaments" class="btn btn-primary" style="display:inline-flex; align-items:center; text-decoration:none;">See all tournaments</a>
              </div>`;
          }
          return;
        }

        if (!res.ok || data.offline || data.error || !data.event) {
          if (data.offline || (res.status >= 500 && res.status <= 599)) {
            updateLiveIndicator('reconnecting');
            showReconnectingBanner();
            if (_isFirstLoad) {
              const headerEl = document.getElementById('tourney-header');
              if (headerEl && (!headerEl.innerHTML || headerEl.innerHTML.trim() === '')) {
                headerEl.innerHTML = `<div style="color:var(--ds-text-muted); padding:32px; text-align:center; font-weight:500;">Connecting to tournament server...</div>`;
              }
            }
            return;
          }
          hideReconnectingBanner();
          if (silent || !_isFirstLoad) {
            updateLiveIndicator(false);
            return;
          }
          if (_isFirstLoad) {
            const headerEl = document.getElementById('tourney-header');
            if (headerEl) {
              headerEl.innerHTML = `
                <div role="alert" style="padding:32px 20px; text-align:center;">
                  <div style="font-size:18px; font-weight:700; color:var(--ds-danger); margin-bottom:6px;">Could not load this tournament</div>
                  <p style="color:var(--ds-text-muted); font-size:14px; margin:0 0 14px;">${esc(data.error || `HTTP ${res.status}`)}</p>
                  <button type="button" class="btn-help-rules" id="btn-retry-tournament">Retry</button>
                </div>`;
              document.getElementById('btn-retry-tournament')?.addEventListener('click', () => loadTournamentData());
            }
          }
          updateLiveIndicator(false);
          return;
        }

        hideReconnectingBanner();



        _lastMatches = data.matches || [];
        _lastTournamentData = data;
        for (const opKey of Object.keys(_pendingOps)) {
          const m = (data.matches || []).find(x => String(x.id) === String(opKey));
          const reopened = _pendingOps[opKey].kind === 'reopen' && m && m.status !== 'completed' && !m.winnerKey && !m.winner_id;
          if (!m || reopened || m.status === 'cancelled' || m.winnerKey || m.winner_id) delete _pendingOps[opKey];
        }

        const newHash = fullDataFingerprint(data);
        const changed = newHash !== _lastMatchHash;
        _lastMatchHash = newHash;

        canManageTournament = Boolean(data.canManage);
        _maxLives = parseInt(data.event?.max_lives, 10) || 1;
        const orgBtn = document.getElementById('btn-organizer-tools');
        if (orgBtn) orgBtn.style.display = canManageTournament ? 'inline-block' : 'none';



        if (data.matches && data.matches.length > 0) {
          _availableRoundsList = [...new Set(
            data.matches
              .filter(m => !(m.isPlacement || m.is_placement_match === 1))
              .map(m => m.round || 1)
          )].sort((a,b) => a - b);
        } else {
          _availableRoundsList = [1];
        }


        if (changed || _isFirstLoad) {
          if (changed && !_isFirstLoad && !skipToast) {
            showToast('Live tournament update received');
          }
          applyStartGate(data.event, data.matches);
          renderHeader(data.event, data.my_registration || null);
          render3v3RolePanel(data);
          renderPodium(data.event.podium, data.participants);
          renderBracket(data.matches);
          renderJudges(data.judges, data.judge_ids);
          renderPlayers(data.participants);
          renderScoreboard(data.matches, data.participants, data.event?.podium || {});
          renderRounds(data.matches);
          _isFirstLoad = false;
        }


        if (data.event.status === 'completed') {
          if (_pollInterval) {
            clearInterval(_pollInterval);
            _pollInterval = null;
          }
          updateLiveIndicator('completed');
        } else {
          updateLiveIndicator(true);
        }
      } catch (err) {
        updateLiveIndicator('reconnecting');
        showReconnectingBanner();
        if (_isFirstLoad) {
          const headerEl = document.getElementById('tourney-header');
          if (headerEl) {
            headerEl.innerHTML = `
              <div role="alert" style="padding:32px 20px; text-align:center;">
                <div style="font-size:18px; font-weight:700; color:var(--ds-danger); margin-bottom:6px;">Could not load this tournament</div>
                <p style="color:var(--ds-text-muted); font-size:14px; margin:0 0 14px;">The server did not answer. Your saved bracket is not affected.</p>
                <button type="button" class="btn-help-rules" id="btn-retry-tournament">Retry</button>
              </div>`;
            document.getElementById('btn-retry-tournament')?.addEventListener('click', () => loadTournamentData());
          }
        }
      }
    }

    function showToast(msg, typeOrDuration) {
      let type = null;
      let duration = typeof typeOrDuration === 'number' ? typeOrDuration : 3000;
      if (typeOrDuration === 'error') { type = 'error'; duration = 6000; }
      if (typeOrDuration === 'success') { type = 'success'; duration = 3000; }
      let container = document.getElementById('toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
      }
      const el = document.createElement('div');
      el.className = type ? `toast-msg toast-${type}` : 'toast-msg';
      el.textContent = msg;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 300);
      }, duration);
    }




    function copyUid(btn, uid) {
      const done = (ok) => {
        const orig = btn.innerHTML;
        btn.innerHTML = ok ? '✓' : '✗';
        btn.style.color = ok ? 'var(--ds-success)' : 'var(--ds-danger)';
        setTimeout(() => {
          btn.innerHTML = orig;
          btn.style.color = '';
        }, 1200);
        if (ok) showToast(`UID ${uid} copied to clipboard`, 10000);
        else showToast('Failed to copy UID');
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(uid).then(() => done(true)).catch(() => done(false));
      } else {
        const ta = document.createElement('textarea');
        ta.value = uid;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          done(true);
        } catch (e) {
          done(false);
        }
        document.body.removeChild(ta);
      }
    }

    function updateLiveIndicator(status) {
      const el = document.getElementById('live-indicator');
      if (!el) return;
      const now = new Date().toLocaleTimeString();
      if (status === 'completed') {
        el.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ds-accent);font-weight:700;">
             Event completed
           </span>`;
      } else if (status === 'reconnecting') {
        el.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ds-warning);font-weight:600;">
             <span style="width:7px;height:7px;border-radius:50%;background:var(--ds-warning);display:inline-block;"></span>
             Reconnecting...
           </span>`;
      } else if (status === true) {
        el.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ds-success);">
             <span style="width:7px;height:7px;border-radius:50%;background:var(--ds-success);display:inline-block;"></span>
             Live • ${now}
           </span>`;
      } else {
        el.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--ds-danger);">
             <span style="width:7px;height:7px;border-radius:50%;background:var(--ds-danger);display:inline-block;"></span>
             Offline
           </span>`;
      }
    }


    let _cachedScoreboardData = {};
    let _cachedRankCtx = null;

      function parseKeyParts(raw) {
        if (!raw) return { userId: '', username: '', ign: '', uid: '', rawStr: '' };
        if (typeof raw === 'object') {
          return {
            userId: String(raw.user_id || raw.userId || ''),
            username: String(raw.username || raw.discordName || ''),
            ign: String(raw.ign || raw.game_username || ''),
            uid: String(raw.uid || raw.game_uid || ''),
            rawStr: String(raw.display || raw.label || raw.raw_key || raw.key || '')
          };
        }
        const str = String(raw).trim();
        if (str.includes('§')) {
          const parts = str.split('§');
          return { userId: parts[0] || '', username: parts[1] || '', ign: parts[2] || '', uid: parts[3] || '', rawStr: str };
        }
        if (/^\d{17,20}$/.test(str)) {
          return { userId: str, username: '', ign: '', uid: '', rawStr: str };
        }
        return { userId: '', username: str, ign: str, uid: '', rawStr: str };
      }

      function getCleanDisplay(p) {
        if (!p) return 'Unknown Player';
        const isRawId = (v) => /^\d{17,21}$/.test(String(v || '').trim()) || /^User \d{17,21}$/.test(String(v || '').trim());
        const hasSep = (v) => String(v || '').includes('§');
        if (typeof p === 'object') {
          if (p.display && !isRawId(p.display) && !hasSep(p.display)) return p.display;
          if (p.label && !isRawId(p.label) && !hasSep(p.label)) return p.label;
          const rawCandidate = p.key || p.display || p.label || '';
          if (hasSep(rawCandidate)) return getCleanDisplay(rawCandidate);
          const ign = p.ign || p.game_username;
          const uname = p.username || p.discordName;
          if (ign && uname && ign !== uname && !isRawId(ign) && !isRawId(uname)) return `${ign} (${uname})`;
          if (ign && !isRawId(ign)) return ign;
          if (uname && !isRawId(uname)) return `@${uname}`;
          const uid = p.user_id || p.userId;
          if (uid && window.UserNamesCache && window.UserNamesCache[uid]) return window.UserNamesCache[uid];
          return 'Fighter';
        }
        const str = String(p).trim();
        if (str.includes('|')) {
          return str.split('|').map(part => getCleanDisplay(part.trim())).filter(Boolean).join(' + ');
        }
        const parts = parseKeyParts(str);
        if (parts.ign && parts.username && parts.ign !== parts.username && !isRawId(parts.ign) && !isRawId(parts.username)) {
          return `${parts.ign} (${parts.username})`;
        }
        if (parts.ign && !isRawId(parts.ign)) return parts.ign;
        if (parts.username && !isRawId(parts.username)) return `@${parts.username}`;
        if (parts.userId && window.UserNamesCache && window.UserNamesCache[parts.userId]) return window.UserNamesCache[parts.userId];
        if (isRawId(parts.rawStr) || hasSep(parts.rawStr)) return 'Fighter';
        return parts.rawStr || 'Fighter';
      }

      function isByeEntry(x) {
        if (!x) return false;
        const str = typeof x === 'object' ? (x.key || x.label || x.username || x.ign || x.rawKey || '') : String(x);
        return String(str).toUpperCase().includes('BYE');
      }

      function renderScoreboard(matches = [], participants = [], podium = {}) {
      const tbody = document.getElementById('scoreboard-tbody');
      if (!tbody) return;

      if ((!participants || participants.length === 0) && (!matches || matches.length === 0)) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:var(--text-muted); padding:20px;">No registered competitors found.</td></tr>`;
        return;
      }

      const playerMap = {};

      function findExistingPlayer(targetKey, targetLabel) {
        const parts = parseKeyParts(targetKey);
        const targetLblStr = getCleanDisplay(targetLabel || targetKey).toLowerCase();

        for (const existingKey of Object.keys(playerMap)) {
          const p = playerMap[existingKey];
          const pParts = parseKeyParts(p.rawKey);

          if (parts.userId && pParts.userId && parts.userId === pParts.userId) return p;
          if (existingKey.toLowerCase() === String(targetKey).toLowerCase()) return p;

          const targetUser = (parts.username || targetLblStr).toLowerCase();
          const targetIgn = (parts.ign || targetLblStr).toLowerCase();

          const pUser = (pParts.username || p.label).toLowerCase();
          const pIgn = (pParts.ign || p.label).toLowerCase();

          if (targetUser && (pUser.includes(targetUser) || targetUser.includes(pUser))) return p;
          if (targetIgn && (pIgn.includes(targetIgn) || targetIgn.includes(pIgn))) return p;
          if (p.label.toLowerCase().includes(targetLblStr) || targetLblStr.includes(p.label.toLowerCase())) return p;
        }
        return null;
      }

      for (const p of (participants || [])) {
        if (isByeEntry(p)) continue;
        const parts = parseKeyParts(p);
        const key = parts.userId || parts.username || parts.rawStr || getCleanDisplay(p);
        if (!key || key === '[object Object]' || isByeEntry(key)) continue;

        const label = getCleanDisplay(p);
        if (isByeEntry(label)) continue;

        const existing = findExistingPlayer(key, label);
        if (!existing) {
          playerMap[key] = {
            rawKey: key,
            label,
            parts,
            uid: parts.uid,
            finalPlacement: p.final_placement || 0,
            participantStatus: p.status,
            approvalStatus: p.approval_status,
            wins: 0,
            losses: 0,
            totalMatches: 0,
            furthestRound: 0,
            lastLossMatchNum: 0,
            h2h: {},
            opponentsList: [],
            opponents: []
          };
        } else {
          if (p.final_placement) existing.finalPlacement = p.final_placement;
          if (p.status) existing.participantStatus = p.status;
          if (p.approval_status) existing.approvalStatus = p.approval_status;
          if (p.uid && !existing.uid) existing.uid = p.uid;
          if (label.length > existing.label.length) existing.label = label;
        }
      }

      function getOrCreatePlayer(pKey, pLabel) {
        if (!pKey || isByeEntry(pKey) || isByeEntry(pLabel)) return null;
        const existing = findExistingPlayer(pKey, pLabel);
        if (existing) return existing;

        const parts = parseKeyParts(pKey);
        const key = parts.userId || parts.username || parts.rawStr || String(pKey);
        const label = getCleanDisplay(pLabel || pKey);
        if (isByeEntry(key) || isByeEntry(label)) return null;

        playerMap[key] = {
          rawKey: key,
          label,
          parts,
          wins: 0,
          losses: 0,
          totalMatches: 0,
          furthestRound: 0,
          lastLossMatchNum: 0,
          h2h: {},
          opponentsList: [],
          opponents: []
        };
        return playerMap[key];
      }

      for (const m of (matches || [])) {


        if (m.isPlacement || m.is_placement_match === 1) continue;

        const obj1 = getOrCreatePlayer(m.players?.[0] || m.player_ids?.[0], m.players?.[0]?.label);
        const obj2 = getOrCreatePlayer(m.players?.[1] || m.player_ids?.[1], m.players?.[1]?.label);

        const mRound = m.round || 1;
        const mNum = m.match_number || 0;

        if (obj1) obj1.furthestRound = Math.max(obj1.furthestRound, mRound);
        if (obj2) obj2.furthestRound = Math.max(obj2.furthestRound, mRound);

        if (m.status === 'completed' && m.winner_id) {
          const winnerStr = String(m.winner_id);
          const isP1Winner = (obj1 && (
            winnerStr === obj1.rawKey ||
            winnerStr === obj1.parts.userId ||
            winnerStr.includes(obj1.parts.username) ||
            (m.winner?.label && obj1.label.includes(m.winner.label))
          ));

          if (obj1) {
            obj1.totalMatches++;
            if (isP1Winner) {
              obj1.wins++;
            } else {
              obj1.losses++;
              obj1.lastLossMatchNum = Math.max(obj1.lastLossMatchNum, mNum);
            }
            if (obj2) {
              obj1.h2h[obj2.rawKey] = isP1Winner ? 1 : -1;
              obj1.opponentsList.push(obj2);
              obj1.opponents.push({
                matchNum: mNum,
                round: mRound,
                opponentLabel: obj2.label,
                isWin: isP1Winner,
                status: m.status,
                createdAt: m.created_at || m.updated_at || m.timestamp || 0,
                matchId: m.id || ''
              });
            }
          }

          if (obj2) {
            obj2.totalMatches++;
            const isP2Winner = !isP1Winner;
            if (isP2Winner) {
              obj2.wins++;
            } else {
              obj2.losses++;
              obj2.lastLossMatchNum = Math.max(obj2.lastLossMatchNum, mNum);
            }
            if (obj1) {
              obj2.h2h[obj1.rawKey] = isP2Winner ? 1 : -1;
              obj2.opponentsList.push(obj1);
              obj2.opponents.push({
                matchNum: mNum,
                round: mRound,
                opponentLabel: obj1.label,
                isWin: isP2Winner,
                status: m.status,
                createdAt: m.created_at || m.updated_at || m.timestamp || 0,
                matchId: m.id || ''
              });
            }
          }
        }
      }

      for (const p of Object.values(playerMap)) {
        if (p.opponentsList.length > 0) {
          const sumRates = p.opponentsList.reduce((sum, opp) => sum + (opp.totalMatches > 0 ? (opp.wins / opp.totalMatches) : 0), 0);
          p.sos = sumRates / p.opponentsList.length;
        } else {
          p.sos = 0;
        }
      }

      _cachedScoreboardData = playerMap;

      const playersList = Object.values(playerMap).filter(p => p && !isByeEntry(p.rawKey) && !isByeEntry(p.label));

      const mainPlayers = playersList.filter(p => !p.participantStatus || p.participantStatus === 'accepted');

      const unavailablePlayers = playersList.filter(p => p.participantStatus && p.participantStatus !== 'accepted');
      const p1st = podium['1st'] ? resolvePodiumDisplay(podium['1st'], participants) : '';
      const p2nd = podium['2nd'] ? resolvePodiumDisplay(podium['2nd'], participants) : '';
      const p3rd = podium['3rd'] ? resolvePodiumDisplay(podium['3rd'], participants) : '';






      const podiumPositions = {};
      for (const [pKey, pName] of Object.entries(podium || {})) {
        const pos = parseInt(pKey, 10);
        if (pos > 0 && pName) podiumPositions[pos] = resolvePodiumDisplay(pName, participants);
      }
      function lockedPlacementOf(p) {
        const fp = p.finalPlacement || 0;
        if (!fp) return 0;
        const podName = podiumPositions[fp];
        if (!podName) return 0;
        return isPodiumMatch(p.label, podName) ? fp : 0;
      }



      const bracketStarted = (matches || []).some(m =>
        !(m.isPlacement || m.is_placement_match === 1) &&
        (m.player_ids || []).some(x => !String(x).toUpperCase().includes('BYE'))
      );

      function isPodiumMatch(pLabel, podName) {
        if (!podName || !pLabel) return false;
        const a = pLabel.toLowerCase();
        const b = String(podName).toLowerCase();
        return a === b || a.includes(b) || b.includes(a);
      }

      mainPlayers.sort((a, b) => {
        const pa = lockedPlacementOf(a);
        const pb = lockedPlacementOf(b);


        if (pa && pb && pa !== pb) {
          return pa - pb;
        }

        if (p1st && isPodiumMatch(a.label, p1st)) return -1;
        if (p1st && isPodiumMatch(b.label, p1st)) return 1;
        if (p2nd && isPodiumMatch(a.label, p2nd)) return -1;
        if (p2nd && isPodiumMatch(b.label, p2nd)) return 1;
        if (p3rd && isPodiumMatch(a.label, p3rd)) return -1;
        if (p3rd && isPodiumMatch(b.label, p3rd)) return 1;

        if (a.h2h && a.h2h[b.rawKey] !== undefined) {
          if (a.h2h[b.rawKey] === 1) return -1;
          if (a.h2h[b.rawKey] === -1) return 1;
        }


        if (b.furthestRound !== a.furthestRound) return b.furthestRound - a.furthestRound;
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (a.losses !== b.losses) return a.losses - b.losses;
        if (Math.abs(b.sos - a.sos) > 1e-9) return b.sos - a.sos;
        return b.lastLossMatchNum - a.lastLossMatchNum;
      });

      _cachedRankCtx = { matches, podium, p1st, p2nd, p3rd, podiumPositions, order: mainPlayers.map(x => x.rawKey) };

      let html = '';
      mainPlayers.forEach((p, idx) => {
        const lfp = lockedPlacementOf(p);
        const rank = lfp || (idx + 1);
        let rankBadgeCls = '';
        let rankIcon = `#${rank}`;
        if (rank === 1) { rankBadgeCls = 'rank-1'; rankIcon = ''; }
        else if (rank === 2) { rankBadgeCls = 'rank-2'; rankIcon = ''; }
        else if (rank === 3) { rankBadgeCls = 'rank-3'; rankIcon = ''; }

        let statusHtml = `<span class="status-pill active">Active</span>`;
        if (lfp === 1 || (p1st && isPodiumMatch(p.label, p1st))) {
          statusHtml = `<span class="status-pill champ">Champion</span>`;
        } else if (lfp === 2 || (p2nd && isPodiumMatch(p.label, p2nd))) {
          statusHtml = `<span class="status-pill runner">Runner-Up</span>`;
        } else if (lfp === 3 || (p3rd && isPodiumMatch(p.label, p3rd))) {
          statusHtml = `<span class="status-pill third">3rd Place</span>`;
        } else if (lfp === 4) {
          statusHtml = `<span class="status-pill elim">#4 Place</span>`;
        } else if (p.participantStatus === 'absent') {
          statusHtml = `<span class="status-pill elim">Left Tournament</span>`;
        } else if (p.participantStatus === 'waitlist') {
          statusHtml = `<span class="status-pill">Waitlist</span>`;
        } else if (p.participantStatus === 'tentative') {
          statusHtml = `<span class="status-pill">Tentative</span>`;
        } else if (p.participantStatus === 'late') {
          statusHtml = `<span class="status-pill">Late</span>`;
        } else if (p.participantStatus && p.participantStatus !== 'accepted') {
          statusHtml = `<span class="status-pill">${esc(p.participantStatus)}</span>`;
        } else if (bracketStarted && p.totalMatches === 0) {
          statusHtml = `<span class="status-pill elim">Eliminated</span>`;
        } else if (p.losses >= (_maxLives || 2)) {
          statusHtml = `<span class="status-pill elim">Eliminated</span>`;
        }

        const winRate = p.totalMatches > 0 ? Math.round((p.wins / p.totalMatches) * 100) : 0;
        const roundText = p.furthestRound > 0 ? `Round ${p.furthestRound}` : 'Registered';

        html += `
          <tr>
            <td data-label="Rank"><div class="rank-badge ${rankBadgeCls}">${rankIcon}</div></td>
            <td data-label="Competitor"><strong style="color:var(--ds-text);">${esc(p.label)}</strong></td>
            <td data-label="Copy UID" style="text-align:center;">${p.uid ? `<button type="button" class="copy-uid-btn" data-click="tournament.copy-uid" data-uid="${esc(p.uid)}" title="Copy UID: ${esc(p.uid)}">Copy</button>` : '<span style="color:var(--ds-text-muted);">—</span>'}</td>
            <td data-label="Status">${statusHtml}</td>
            <td data-label="Wins" style="text-align:center;"><strong style="color:var(--ds-success);">${p.wins}</strong></td>
            <td data-label="Losses" style="text-align:center;"><strong style="color:var(--ds-danger);">${p.losses}</strong></td>
            <td data-label="Win Rate" style="text-align:center;"><span class="winrate"><span class="winrate-fill" style="width:${Math.max(winRate, 2)}%"></span></span>${winRate}%</td>
            <td data-label="Furthest Round"><span style="color:var(--ds-text-muted); font-size:14px;">${roundText}</span></td>
            <td data-label="Why / History" style="text-align:right; white-space:nowrap;">
              <button type="button" class="btn-why" data-click="tournament.open-rank-reason" data-key="${esc(p.rawKey)}" title="Why is this player ranked here?">Why</button>
              <button type="button" class="btn-history" data-click="tournament.open-history" data-key="${esc(p.rawKey)}">History</button>
            </td>
          </tr>
        `;
      });

      tbody.innerHTML = html;


      const unavailableSection = document.getElementById('unavailable-section');
      const unavailableTbody = document.getElementById('scoreboard-unavailable-tbody');
      if (unavailableSection && unavailableTbody) {
        if (unavailablePlayers.length === 0) {
          unavailableSection.style.display = 'none';
        } else {
          let uhtml = '';
          unavailablePlayers.forEach(p => {
            let uStatus = `<span class="status-pill">${esc(p.participantStatus)}</span>`;
            if (p.participantStatus === 'absent') uStatus = `<span class="status-pill elim">Declined</span>`;
            else if (p.participantStatus === 'tentative') uStatus = `<span class="status-pill">Tentative</span>`;
            else if (p.participantStatus === 'late') uStatus = `<span class="status-pill">Late</span>`;
            else if (p.participantStatus === 'waitlist') uStatus = `<span class="status-pill">Waitlist</span>`;
            else if ((p.approvalStatus || 'approved') === 'pending') uStatus = `<span class="status-pill">Pending Approval</span>`;
            uhtml += `
              <tr>
                <td data-label="Competitor"><strong style="color:var(--ds-text);">${esc(p.label)}</strong></td>
                <td data-label="Copy UID" style="text-align:center;">${p.uid ? `<button type="button" class="copy-uid-btn" data-click="tournament.copy-uid" data-uid="${esc(p.uid)}" title="Copy UID: ${esc(p.uid)}">Copy</button>` : '<span style="color:var(--ds-text-muted);">—</span>'}</td>
                <td data-label="Status">${uStatus}</td>
              </tr>
            `;
          });
          unavailableTbody.innerHTML = uhtml;
          unavailableSection.style.display = '';
        }
      }
    }

    function openRankingRulesModal() {
      activateTournamentTab('rules');
    }

    function closeRankingRulesModal() {
      activateTournamentTab('standings');
    }

    function openPlayerHistory(rawKey) {
      const p = _cachedScoreboardData[rawKey];
      if (!p) return;

      document.getElementById('modal-player-name').innerHTML = `Battle History: <strong>${esc(p.label)}</strong>`;

      const winRate = p.totalMatches > 0 ? Math.round((p.wins / p.totalMatches) * 100) : 0;
      document.getElementById('modal-player-summary').innerHTML = `
        <div class="summary-item">
          <span class="lbl">Record (W-L)</span>
          <span class="val" style="color:var(--ds-success);">${p.wins} W <span style="color:var(--ds-text-muted);">/</span> <span style="color:var(--ds-danger);">${p.losses} L</span></span>
        </div>
        <div class="summary-item">
          <span class="lbl">Win Rate</span>
          <span class="val">${winRate}%</span>
        </div>
        <div class="summary-item">
          <span class="lbl">Total Battles</span>
          <span class="val">${p.totalMatches}</span>
        </div>
        <div class="summary-item">
          <span class="lbl">Furthest Round</span>
          <span class="val" style="color:var(--ds-accent);">Round ${p.furthestRound || 1}</span>
        </div>
      `;

      const tbody = document.getElementById('modal-history-tbody');
      if (!p.opponents || p.opponents.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5">${tourEmptyHtml('swords', 'No battles recorded yet.', true)}</td></tr>`;
      } else {
        let html = '';
        p.opponents.slice().sort((a, b) => {
          const ta = listTimeMs(a.createdAt);
          const tb = listTimeMs(b.createdAt);
          if (ta !== tb) return tb - ta;
          if ((b.round || 0) !== (a.round || 0)) return (b.round || 0) - (a.round || 0);
          if ((b.matchNum || 0) !== (a.matchNum || 0)) return (b.matchNum || 0) - (a.matchNum || 0);
          return String(a.matchId || '').localeCompare(String(b.matchId || ''));
        }).forEach(m => {
          const outcomeBadge = m.isWin
            ? `<span style="color:var(--ds-success); font-weight:bold;">WIN</span>`
            : `<span style="color:var(--ds-danger); font-weight:bold;">LOSS</span>`;
          const rTypeTag = getMatchTypeTag(m, m.round || 1, 99);
          const rTypeHtml = `<span style="font-size:12px; color:${rTypeTag.color};">${rTypeTag.tag}</span>`;
          html += `
            <tr>
              <td data-label="Match #"><strong>Match #${m.matchNum || '?'}</strong></td>
              <td data-label="Round">Round ${m.round || '?'}<br>${rTypeHtml}</td>
              <td data-label="Opponent"><strong>${esc(m.opponentLabel)}</strong></td>
              <td data-label="Outcome" style="text-align:center;">${outcomeBadge}</td>
              <td data-label="Status"><span style="color:var(--ds-text-muted); font-size:12px;">${esc(m.status)}</span></td>
            </tr>
          `;
        });
        tbody.innerHTML = html;
      }

      document.getElementById('history-modal').style.display = 'flex';
    }

    function closePlayerHistory() {
      document.getElementById('history-modal').style.display = 'none';
    }

    function closeRankReason() {
      document.getElementById('rank-reason-modal').style.display = 'none';
    }

    function _podiumLabelMatch(a, b) {
      if (!a || !b) return false;
      const x = String(a).toLowerCase();
      const y = String(b).toLowerCase();
      return x === y || x.includes(y) || y.includes(x);
    }

    function _lockedPlacementNow(p) {
      const ctx = _cachedRankCtx || {};
      const fp = p.finalPlacement || 0;
      if (!fp) return 0;
      const podName = (ctx.podiumPositions || {})[fp];
      if (!podName) return 0;
      return _podiumLabelMatch(p.label, podName) ? fp : 0;
    }

    function _decidingMatch(a, b) {
      const ms = (_cachedRankCtx && _cachedRankCtx.matches) || [];
      let best = null;
      for (const m of ms) {
        if (m.isPlacement || m.is_placement_match === 1) continue;
        if (m.status !== 'completed' || !m.winner_id) continue;
        const ids = (m.player_ids || []).map(k => String(k).split('§')[0]);
        if (!ids.includes(a.rawKey) || !ids.includes(b.rawKey)) continue;
        if (!best || (m.match_number || 0) > (best.match_number || 0)) best = m;
      }
      return best;
    }

    function explainWhyAbove(top, bot) {
      const ctx = _cachedRankCtx || {};
      const tl = _lockedPlacementNow(top);
      const bl = _lockedPlacementNow(bot);
      if (tl && bl && tl !== bl) {
        return `<b>Placement Decider</b> — ${esc(top.label)} won the deadlock match and locked <b>#${tl}</b>, ${esc(bot.label)} locked <b>#${bl}</b>.`;
      }
      if (ctx.p1st && _podiumLabelMatch(top.label, ctx.p1st)) return `<b>Podium Lock (#1 Champion)</b> — ${esc(top.label)} holds the champion placement.`;
      if (ctx.p2nd && _podiumLabelMatch(top.label, ctx.p2nd)) return `<b>Podium Lock (#2 Runner-Up)</b> — ${esc(top.label)} holds the runner-up placement.`;
      if (ctx.p3rd && _podiumLabelMatch(top.label, ctx.p3rd)) return `<b>Podium Lock (#3 Place)</b> — ${esc(top.label)} holds the #3 podium placement.`;

      const h = top.h2h ? top.h2h[bot.rawKey] : undefined;
      if (h === 1) {
        const m = _decidingMatch(top, bot);
        const ref = m ? ` (Match #${m.match_number}, Round ${m.round || 1})` : '';
        return `<b>Head-to-Head</b> — ${esc(top.label)} <b>beat</b> ${esc(bot.label)}${ref}. A direct win outranks every stat tie-breaker.`;
      }
      if (h === -1) {
        return `<b>Head-to-Head</b> — ${esc(top.label)} <b>lost</b> to ${esc(bot.label)} in their meeting, but still ranks above on bracket depth.`;
      }
      if (top.furthestRound !== bot.furthestRound) {
        return `<b>Furthest Round</b> — ${esc(top.label)} reached <b>Round ${top.furthestRound}</b>, ${esc(bot.label)} stopped at <b>Round ${bot.furthestRound}</b>.`;
      }
      if (top.wins !== bot.wins) {
        return `<b>More wins</b> — ${top.wins} W vs ${bot.wins} W.`;
      }
      if (top.losses !== bot.losses) {
        return `<b>Fewer losses</b> — ${top.losses} L vs ${bot.losses} L.`;
      }
      if (Math.abs((top.sos || 0) - (bot.sos || 0)) > 1e-9) {
        const pct = x => Math.round((x || 0) * 100);
        return `<b>Strength of schedule</b> — faced tougher opponents (${pct(top.sos)}% vs ${pct(bot.sos)}% avg opponent win-rate).`;
      }
      if ((top.lastLossMatchNum || 0) !== (bot.lastLossMatchNum || 0)) {
        return `<b>Eliminated Later</b> — ${esc(top.label)}'s last loss was Match #${top.lastLossMatchNum || 0} vs ${esc(bot.label)}'s Match #${bot.lastLossMatchNum || 0}.`;
      }
      return `<b>Statistically tied</b> (${top.wins}-${top.losses}, Round ${top.furthestRound || 1}) — held rank by positional/seed order.`;
    }

    function openRankReason(rawKey) {
      const p = _cachedScoreboardData[rawKey];
      const ctx = _cachedRankCtx || {};
      const order = ctx.order || [];
      const idx = order.indexOf(rawKey);
      if (!p || idx < 0) return;

      const lfp = _lockedPlacementNow(p);
      const rank = lfp || (idx + 1);
      const aboveRaw = idx > 0 ? order[idx - 1] : null;
      const belowRaw = idx < order.length - 1 ? order[idx + 1] : null;
      const above = aboveRaw ? _cachedScoreboardData[aboveRaw] : null;
      const below = belowRaw ? _cachedScoreboardData[belowRaw] : null;
      const aboveRank = above ? (_lockedPlacementNow(above) || idx) : 0;
      const belowRank = below ? (_lockedPlacementNow(below) || (idx + 2)) : 0;

      const winRate = p.totalMatches > 0 ? Math.round((p.wins / p.totalMatches) * 100) : 0;

      document.getElementById('rank-reason-title').innerHTML = `Why is <strong>${esc(p.label)}</strong> #${rank}?`;
      document.getElementById('rank-reason-summary').innerHTML = `
        <div class="summary-item"><span class="lbl">Current Rank</span><span class="val" style="color:var(--ds-accent);">#${rank} of ${order.length}</span></div>
        <div class="summary-item"><span class="lbl">Record (W-L)</span><span class="val">${p.wins} W / ${p.losses} L</span></div>
        <div class="summary-item"><span class="lbl">Win Rate</span><span class="val">${winRate}%</span></div>
        <div class="summary-item"><span class="lbl">Furthest Round</span><span class="val" style="color:var(--ds-accent);">Round ${p.furthestRound || 1}</span></div>
      `;

      let body = '';
      if (above) {
        body += `<div class="rank-reason-block">
          <div class="rank-reason-head">Ranked <b style="color:var(--ds-danger);">BELOW</b> <strong>${esc(above.label)}</strong> (#${aboveRank}) — why ${esc(above.label)} is ahead:</div>
          <div class="rank-reason-text">${explainWhyAbove(above, p)}</div>
        </div>`;
      } else {
        body += `<div class="rank-reason-block">
          <div class="rank-reason-head">Top of the standings — nobody ranks above ${esc(p.label)}.</div>
        </div>`;
      }

      if (below) {
        body += `<div class="rank-reason-block">
          <div class="rank-reason-head">Ranked <b style="color:var(--ds-success);">ABOVE</b> <strong>${esc(below.label)}</strong> (#${belowRank}) — why ${esc(p.label)} is ahead:</div>
          <div class="rank-reason-text">${explainWhyAbove(p, below)}</div>
        </div>`;
      } else {
        body += `<div class="rank-reason-block">
          <div class="rank-reason-head">Lowest rank — nobody is ranked below ${esc(p.label)}.</div>
        </div>`;
      }

      document.getElementById('rank-reason-body').innerHTML = body;
      document.getElementById('rank-reason-modal').style.display = 'flex';
    }


    document.addEventListener('visibilitychange', () => {
      if (_tournamentNotFound) return;
      if (document.hidden) {
        if (_pollInterval) {
          clearInterval(_pollInterval);
          _pollInterval = null;
        }
      } else {
        loadTournamentData(true);
        if (!_pollInterval) _pollInterval = setInterval(() => loadTournamentData(true), 10000);
      }
    });






    const _clickActions = Object.create(null);

    document.addEventListener('click', function (ev) {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;
      const el = target.closest('[data-click]');
      if (!el) return;
      const action = _clickActions[el.getAttribute('data-click')];
      if (action) action(el, ev);
    }, false);

    _clickActions['tournament.toggle-theme'] = function () { toggleTournamentTheme(); };
    _clickActions['tournament.copy-uid'] = function (el) { copyUid(el, el.dataset.uid); };
    _clickActions['tournament.open-rules'] = function () { openRankingRulesModal(); };
    _clickActions['tournament.close-rules'] = function () { closeRankingRulesModal(); };
    _clickActions['tournament.open-history'] = function (el) { openPlayerHistory(el.dataset.key); };
    _clickActions['tournament.close-history'] = function () { closePlayerHistory(); };
    _clickActions['tournament.history-overlay'] = function (el, ev) {
      if (ev.target === el) closePlayerHistory();
    };
    _clickActions['tournament.open-rank-reason'] = function (el) { openRankReason(el.dataset.key); };
    _clickActions['tournament.close-rank-reason'] = function () { closeRankReason(); };
    _clickActions['tournament.rank-reason-overlay'] = function (el, ev) {
      if (ev.target === el) closeRankReason();
    };
    _clickActions['tournament.reason-to-rules'] = function () {
      closeRankReason();
      openRankingRulesModal();
    };


    document.querySelectorAll('.tournament-tabs [data-tab]').forEach(btn => {
      btn.addEventListener('click', () => activateTournamentTab(btn.dataset.tab));
    });

    (function mountRulesContent() {
      const modal = document.getElementById('ranking-rules-modal');
      const host = document.getElementById('ranking-rules-content');
      if (!host) return;
      if (modal) {
        const body = modal.querySelector('.modal-body');
        if (body) {
          body.removeAttribute('style');
          host.appendChild(body);
        }
        modal.remove();
      }
    })();

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const imbalance = document.getElementById('modal-3v3-imbalance');
      if (imbalance && imbalance.style.display === 'flex') {
        imbalance.style.display = 'none';
        return;
      }
      const historyModal = document.getElementById('history-modal');
      if (historyModal && historyModal.style.display === 'flex') {
        closePlayerHistory();
        return;
      }
      const rankModal = document.getElementById('rank-reason-modal');
      if (rankModal && rankModal.style.display === 'flex') {
        closeRankReason();
      }
    });

    syncThemeToggle();
    activateTournamentTab(desiredTabFromLocation(), { push: false });

    loadTournamentData();
    _pollInterval = setInterval(() => loadTournamentData(true), 10000);
