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
          copyBtn.textContent = '✓ Copied Code!';
        });
      } catch {}
    });
  }

  if (port) {
    try {
      fetch('http://127.0.0.1:' + port + '/callback?code=' + encodeURIComponent(code), { mode: 'no-cors' })
        .then(function () {
          if (st) st.textContent = '✓ Connected to MoonStomper app!';
        })
        .catch(function () {});
    } catch {}
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code);
    }
  } catch {}
  setTimeout(function () {
    if (st && st.textContent.indexOf('Connected') === -1) {
      st.textContent = 'Authentication complete! Return to MoonStomper.';
    }
  }, 1500);


  var signInLink = document.getElementById('signin-link');
  if (signInLink) {
    signInLink.addEventListener('click', function () { this.select(); });
  }
})();
