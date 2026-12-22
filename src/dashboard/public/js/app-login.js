(function () {
  'use strict';
  var root = document.getElementById('app-login-root');
  if (!root) return;

  var code = decodeURIComponent(root.getAttribute('data-code') || '');
  var hostURI = decodeURIComponent(root.getAttribute('data-host') || '');
  var deepLink = 'moonstomper://auth?code=' + encodeURIComponent(code) + '&host=' + encodeURIComponent(hostURI);
  var intentLink = 'intent://auth?code=' + encodeURIComponent(code) + '&host=' + encodeURIComponent(hostURI) + '#Intent;scheme=moonstomper;package=com.moonstomper.chat;end';
  var portAttr = root.getAttribute('data-port');
  var port = portAttr ? parseInt(portAttr, 10) : null;
  var st = document.getElementById('redir-status');




  var ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) {
    try { window.location.href = intentLink; } catch {}
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    try { window.location.href = deepLink; } catch {}
  }

  var copyBtn = document.getElementById('copy-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      try {
        navigator.clipboard.writeText(code).then(function () {
          copyBtn.textContent = 'Copied Code!';
        });
      } catch {}
    });
  }

  // The desktop app listens on 127.0.0.1 and expects a top-level visit to
  // /callback?code=... A fetch to loopback is blocked by the page CSP
  // (connect-src 'self'), so navigate instead. Only for the port range the
  // app asks for; the manual copy/deep-link fallback below stays.
  if (port && port >= 1025 && port <= 65534) {
    try {
      if (st) st.textContent = 'Connected to MoonStomper app!';
      window.location.replace('http://127.0.0.1:' + port + '/callback?code=' + encodeURIComponent(code));
    } catch {}
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code);
    }
  } catch {}
  setTimeout(function () {
    if (st && st.textContent.indexOf('Connected') === -1) {
      st.textContent = 'Authentication complete! Tap "Open MoonStomper App" to finish.';
    }
  }, 1500);
})();
