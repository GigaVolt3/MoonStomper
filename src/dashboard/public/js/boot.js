(function applyThemeBeforePaint() {
  var stored = null;
  var pref = null;
  try {
    stored = localStorage.getItem('theme') || localStorage.getItem('wiki-theme');
    pref = localStorage.getItem('moonstomper_theme_pref');
  } catch (e) {}
  var theme = (stored === 'light' || stored === 'dark') ? stored : 'dark';
  if (pref === 'system') {
    try {
      theme = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    } catch (e) {}
  }
  document.documentElement.setAttribute('data-theme', theme);
})();

(function markExcludedAdRouteEarly() {
  try {
    var search = typeof location !== 'undefined' && typeof location.search === 'string' ? location.search : '';
    var path = typeof location !== 'undefined' && typeof location.pathname === 'string' ? location.pathname.toLowerCase() : '';
    var inApp = search.indexOf('app=1') !== -1 || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('ms_app') === '1');
    var excludedPath = /^\/(?:owner-|wiki-admin|guild-|user-chat|messages|wiki-mobile)/i.test(path);
    if (inApp || excludedPath) {
      document.documentElement.setAttribute('data-ads-excluded', '1');
    }
  } catch {}
})();




document.addEventListener('DOMContentLoaded', function () {
  if (document.documentElement.getAttribute('data-ads-excluded') === '1' && document.body) {
    document.body.classList.add('ads-excluded');
  }
  function enable(link) {
    if (link.dataset.mediaOnload) link.media = link.dataset.mediaOnload;
  }
  document.querySelectorAll('link[data-media-onload]').forEach(function (link) {
    if (link.sheet) {
      enable(link);
    } else {
      link.addEventListener('load', function () { enable(link); });
    }
  });
});


document.addEventListener('DOMContentLoaded', function () {
  fetch('/api/dev/status').then(r => r.json().catch(() => ({}))).then(function (data) {
    var demoSection = document.getElementById('demo-section');
    if (data && data.demoEnabled === false && demoSection) demoSection.style.display = 'none';
    var devDetails = document.getElementById('developer-demo-details');
    if (devDetails && data && data.demoEnabled === false && !data.devMode) devDetails.style.display = 'none';
    if (data && data.devMode) {
      document.getElementById('dev-login-section').style.display = 'block';
      var badge = document.getElementById('dev-mode-badge');
      if (badge) {
        badge.hidden = false;
        fetch('/api/version').then(r => r.json().catch(() => ({}))).then(function (v) {
          if (v && v.version) {
            var ver = document.getElementById('dev-mode-version');
            if (ver) ver.textContent = 'v' + String(v.version).slice(0, 10);
          }
        }).catch(function () {});
      }
    }
  }).catch(function () {});

  fetch('/api/version').then(function (r) { return r.json(); }).then(function (v) {
    if (!v || !v.version) return;
    var hero = document.getElementById('hero-version');
    if (hero) hero.textContent = 'v' + String(v.version).slice(0, 10);
    var dev = document.getElementById('dev-mode-version');
    if (dev) dev.textContent = 'v' + String(v.version).slice(0, 10);
  }).catch(function () {});
});

document.addEventListener('click', function (e) {
  var btn = e.target.closest('.dev-login-btn');
  if (!btn) return;
  var role = btn.getAttribute('data-role');
  fetch('/api/dev/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: role })
  }).then(function (res) {
    if (res.ok) window.location.reload();
    else alert('Dev login failed');
  }).catch(function (err) { alert('Dev login error: ' + err.message); });
});


document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-icon');
  if (btn && icon) {
    var updateIcon = function () {
      var theme = document.documentElement.getAttribute('data-theme');
      icon.setAttribute('data-lucide', theme === 'light' ? 'sun' : 'moon');
      if (window.lucide) lucide.createIcons();
    };
    updateIcon();
    btn.addEventListener('click', function () {
      var theme = document.documentElement.getAttribute('data-theme');
      var next = theme === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('theme', next);
      updateIcon();
    });
  }
});


document.addEventListener('DOMContentLoaded', () => {
  const wrap = document.getElementById('dl-wrap');
  const btn = document.getElementById('download-btn');
  const drop = document.getElementById('dl-drop');
  if (!wrap || !btn || !drop) return;
  const close = () => { drop.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    drop.hidden = !drop.hidden;
    btn.setAttribute('aria-expanded', String(!drop.hidden));
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#dl-wrap')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  fetch('/api/downloads/info', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(info => {
    document.querySelectorAll('.dl-size').forEach(el => {
      const d = info[el.dataset.size];
      if (d && d.bytes > 0) {
        const verStr = (d.version && d.version !== '0.0.0') ? `v${d.version} · ` : '';
        el.textContent = verStr + (d.bytes / 1048576).toFixed(1) + ' MB';
      }
    });
    if (info.pc?.file) {
      document.querySelectorAll('a[href^="/downloads/pc"]').forEach(a => {
        a.href = `/downloads/${encodeURIComponent(info.pc.file)}?t=${Date.now()}`;
      });
    }
    if (info.mobile?.file) {
      document.querySelectorAll('a[href^="/downloads/mobile"]').forEach(a => {
        a.href = `/downloads/${encodeURIComponent(info.mobile.file)}?t=${Date.now()}`;
      });
    }
  }).catch(() => {});
});


document.addEventListener('DOMContentLoaded', () => {

  const params = new URLSearchParams(window.location.search);
  const err = params.get('error');
  const loggedOut = params.get('logout') || params.get('logged_out');
  const authRequired = params.get('auth_required');

  const alertBanner = document.getElementById('login-alert-banner');
  const alertTitle = document.getElementById('login-alert-title');
  const alertMsg = document.getElementById('login-alert-msg');
  const alertIcon = document.getElementById('login-alert-icon');
  const alertDismiss = document.getElementById('login-alert-dismiss');

  if (alertBanner && alertTitle && alertMsg) {
    let showAlert = false;
    let variant = 'alert-info';
    let title = 'Notice';
    let message = '';
    let icon = 'info';

    if (err === 'session_expired') {
      showAlert = true;
      variant = 'alert-warning';
      title = 'Session Expired';
      message = 'Your session timed out. Please sign in with Discord to continue.';
      icon = 'clock';
    } else if (err === 'access_denied') {
      showAlert = true;
      variant = 'alert-error';
      title = 'Access Denied';
      message = 'You must belong to an approved MoonStomper Discord server to enter.';
      icon = 'shield-alert';
    } else if (err === 'oauth_failed' || err === 'csrf_failed') {
      showAlert = true;
      variant = 'alert-error';
      title = 'Authentication Error';
      message = 'Discord authorization failed or was cancelled. Please try again.';
      icon = 'alert-triangle';
    } else if (err) {
      showAlert = true;
      variant = 'alert-error';
      title = 'Sign-In Error';
      message = decodeURIComponent(err.replace(/\+/g, ' '));
      icon = 'alert-circle';
    } else if (loggedOut) {
      showAlert = true;
      variant = 'alert-success';
      title = 'Signed Out';
      message = 'You have safely logged out of your account.';
      icon = 'check-circle';
    } else if (authRequired) {
      showAlert = true;
      variant = 'alert-info';
      title = 'Sign-In Required';
      message = 'Please log in with Discord to view that page.';
      icon = 'lock';
    }

    if (showAlert) {
      alertBanner.className = 'login-alert ' + variant;
      alertTitle.textContent = title;
      alertMsg.textContent = message;
      if (alertIcon) alertIcon.setAttribute('data-lucide', icon);
      alertBanner.classList.remove('hidden');
      if (window.lucide) lucide.createIcons();
    }

    if (alertDismiss) {
      alertDismiss.addEventListener('click', () => {
        alertBanner.classList.add('hidden');
      });
    }
  }


  const loginBtn = document.getElementById('login-btn');
  const spinnerText = document.getElementById('login-discord-text');
  const spinner = document.getElementById('login-discord-spinner');
  if (loginBtn) {
    loginBtn.addEventListener('click', (e) => {
      if (loginBtn.getAttribute('aria-busy') === 'true') {
        e.preventDefault();
        return;
      }
      loginBtn.setAttribute('aria-busy', 'true');
      if (spinnerText) spinnerText.textContent = 'Redirecting to Discord...';
      if (spinner) spinner.classList.remove('hidden');
    });
  }
});


document.addEventListener('DOMContentLoaded', () => {
  const demoBtn = document.getElementById('try-demo-btn');
  if (demoBtn) {
    const showDemoError = (msg) => {
      const banner = document.getElementById('login-alert-banner');
      const title = document.getElementById('login-alert-title');
      const msgEl = document.getElementById('login-alert-msg');
      if (!banner || !title || !msgEl) return;
      title.textContent = 'Demo unavailable';
      msgEl.textContent = msg;
      banner.className = 'login-alert alert-error';
    };
    demoBtn.addEventListener('click', async () => {
      const originalHtml = demoBtn.innerHTML;
      demoBtn.disabled = true;
      demoBtn.innerHTML = '<span style="display:inline-block;width:16px;height:16px;border:2px solid rgba(var(--rgb-white), 0.3);border-top-color:white;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:8px;vertical-align:middle"></span> Creating demo...';
      try {
        const res = await fetch('/auth/test-login', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (data && data.success) {
          window.location.reload();
        } else {
          showDemoError(data && data.error ? data.error : 'Failed to create demo session');
          demoBtn.disabled = false;
          demoBtn.innerHTML = originalHtml;
        }
      } catch (err) {
        showDemoError(err.message);
        demoBtn.disabled = false;
        demoBtn.innerHTML = originalHtml;
      }
    });
  }
});



document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('sidebar-toggle');
  if (toggle) {
    toggle.addEventListener('click', function () {
      if (typeof window.toggleSidebar === 'function') window.toggleSidebar();
    });
  }
});



document.addEventListener('error', function (event) {
  var avatar = event.target;
  if (!avatar || avatar.id !== 'nav-avatar') return;
  avatar.onerror = null;
  avatar.src = 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%236366F1%22><circle cx=%2212%22 cy=%2212%22 r=%2210%22 fill=%22%23312E81%22/><text x=%2212%22 y=%2216%22 font-size=%2212%22 font-weight=%22bold%22 text-anchor=%22middle%22 fill=%22%23FFFFFF%22>U</text></svg>';
}, true);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  });
}
