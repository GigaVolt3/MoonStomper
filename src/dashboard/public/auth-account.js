/* App-account authentication for the MoonStomper dashboard login screen. */
(function () {
  'use strict';

  var loginScreen = document.getElementById('login-screen');
  if (!loginScreen) return;

  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-auth-tab]'));
  var discordPanel = document.getElementById('auth-panel-discord');
  var panels = {
    discord: discordPanel,
    signin: document.getElementById('auth-panel-signin'),
    signup: document.getElementById('auth-panel-signup')
  };
  var otpPanel = document.getElementById('auth-panel-otp');
  var passwordSheet = document.getElementById('password-sheet');
  var passwordToggle = document.getElementById('auth-toggle-password');
  var passwordHide = document.getElementById('auth-hide-password');
  var sheetObscured = [
    discordPanel,
    document.getElementById('login-main-note'),
    document.getElementById('login-downloads'),
    document.getElementById('developer-demo-details'),
    loginScreen.querySelector('.login-primary-actions'),
    loginScreen.querySelector('.login-ghost-links'),
    loginScreen.querySelector('.login-footer-meta')
  ].filter(Boolean);

  function setPasswordSheetOpen(open, focusFirst) {
    if (!passwordSheet) return;
    passwordSheet.hidden = !open;
    sheetObscured.forEach(function (el) { el.hidden = open; });
    if (!open) {
      var otpActive = otpPanel && !otpPanel.hidden;
      if (!otpActive) {
        if (signinForm) signinForm.hidden = false;
        if (resetForm) resetForm.hidden = true;
        if (panels.signin) {
          panels.signin.hidden = false;
          panels.signin.classList.add('is-active');
        }
        setActiveTab('signin');
      }
      if (passwordHide) passwordHide.hidden = Boolean(otpActive);
    }
    if (passwordToggle) passwordToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && focusFirst) {
      var first = null;
      var otpPanelEl = document.getElementById('auth-panel-otp');
      var resetEl = document.getElementById('auth-panel-reset');
      if (otpPanelEl && !otpPanelEl.hidden) first = document.getElementById('otp-0');
      else if (resetEl && !resetEl.hidden) first = document.getElementById('rp-discord');
      else first = document.getElementById('si-identifier');
      if (first) {
        try { first.scrollIntoView({ block: 'center' }); } catch (e) {}
        try { first.focus(); } catch (e) {}
      }
    }
  }
  var signinForm = document.getElementById('auth-panel-signin-form');
  var resetForm = document.getElementById('auth-panel-reset');
  var alertBanner = document.getElementById('login-alert-banner');
  var alertTitle = document.getElementById('login-alert-title');
  var alertMsg = document.getElementById('login-alert-msg');
  var alertIcon = document.getElementById('login-alert-icon');
  var alertDismiss = document.getElementById('login-alert-dismiss');
  var otpInputs = Array.prototype.slice.call(document.querySelectorAll('#auth-otp-inputs input'));
  var otpError = document.getElementById('auth-dm-error');
  var otpErrorMessage = document.getElementById('auth-dm-error-msg');
  var otpErrorTitle = document.getElementById('auth-dm-error-title');
  var otpInstructions = document.getElementById('auth-dm-instructions');
  var inviteButton = document.getElementById('join-discord-btn');
  var otpUser = document.getElementById('auth-dm-user');
  var otpTitle = document.getElementById('otp-title');
  var otpSubtitle = document.getElementById('otp-subtitle');
  var otpResetFields = document.getElementById('otp-reset-fields');
  var resendButton = document.getElementById('otp-resend');
  var state = {
    kind: null,
    pending: null,
    resendAt: 0,
    timer: null
  };

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try { window.lucide.createIcons(); } catch (e) {}
    }
  }

  function getPostLoginTarget() {
    var next = null;
    try {
      next = new URLSearchParams(window.location.search).get('next') ||
        window.sessionStorage.getItem('moonstomper_login_next');
      window.sessionStorage.removeItem('moonstomper_login_next');
    } catch (e) {}
    if (typeof next === 'string') {
      var trimmed = next.trim();
      if (trimmed.indexOf('/') === 0 && trimmed.indexOf('//') !== 0) {
        return trimmed;
      }
    }
    return '/';
  }

  function setAlert(message, variant) {
    if (!alertBanner || !alertMsg) return;
    alertBanner.className = 'login-alert ' + (variant || 'alert-error');
    if (alertTitle) alertTitle.textContent = variant === 'alert-success' ? 'Success' : 'Notice';
    alertMsg.textContent = message;
    if (alertIcon) {
      alertIcon.setAttribute('data-lucide', variant === 'alert-success' ? 'check-circle' : 'alert-circle');
    }
    alertBanner.classList.remove('hidden');
    refreshIcons();
  }

  function clearAlert() {
    if (alertBanner) alertBanner.classList.add('hidden');
  }

  function setActiveTab(name) {
    tabs.forEach(function (tab) {
      var active = tab.getAttribute('data-auth-tab') === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function showPanel(name) {
    var step = name === 'reset' || name === 'otp' ? name : (name === 'signup' ? 'signup' : 'signin');
    if (step === 'signin' || step === 'signup' || step === 'reset' || step === 'otp') setPasswordSheetOpen(true);
    var isOtp = step === 'otp';
    var isSignup = step === 'signup';
    if (discordPanel) {
      discordPanel.hidden = true;
      discordPanel.classList.remove('is-active');
    }
    if (passwordHide) passwordHide.hidden = step === 'reset' || step === 'otp';
    if (panels.signin) {
      var showSignin = !isOtp && !isSignup;
      panels.signin.hidden = !showSignin;
      panels.signin.classList.toggle('is-active', showSignin);
    }
    if (panels.signup) {
      panels.signup.hidden = !isSignup;
      panels.signup.classList.toggle('is-active', isSignup);
    }
    if (signinForm) signinForm.hidden = step === 'reset' || isOtp;
    if (resetForm) resetForm.hidden = step !== 'reset';
    if (otpPanel) {
      otpPanel.hidden = !isOtp;
      otpPanel.classList.toggle('is-active', isOtp);
    }
    setActiveTab(step);
    clearAlert();
  }

  function showReset(show) {
    if (!signinForm || !resetForm) return;
    signinForm.hidden = Boolean(show);
    resetForm.hidden = !show;
    if (otpPanel) {
      otpPanel.hidden = true;
      otpPanel.classList.remove('is-active');
    }
    if (panels.signin) {
      panels.signin.hidden = false;
      panels.signin.classList.add('is-active');
    }
    setActiveTab(show ? 'reset' : 'signin');
    if (passwordHide) passwordHide.hidden = Boolean(show);
    clearAlert();
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      button.dataset.idleLabel = button.textContent;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      if (label) button.textContent = label;
    } else {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (button.dataset.idleLabel) {
        button.textContent = button.dataset.idleLabel;
        delete button.dataset.idleLabel;
      }
    }
  }

  async function request(path, options) {
    var response = await fetch(path, Object.assign({
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }
    }, options || {}));
    var data = {};
    try { data = await response.json(); } catch (e) {}
    if (!response.ok) {
      var error = new Error(data.error || 'Something went wrong. Please try again.');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function showDmError(error) {
    if (!otpError) return;
    var data = (error && error.data) || {};
    if (otpErrorTitle) otpErrorTitle.textContent = data.code === 'DM_CLOSED'
      ? 'Discord DMs are closed'
      : 'Discord DM could not be delivered';
    if (otpErrorMessage) otpErrorMessage.textContent = data.error || error.message || 'Discord could not deliver your code.';
    if (otpInstructions) {
      otpInstructions.textContent = data.instructions || 'Join the MoonStomper Discord server, enable direct messages from server members, then request a new code.';
      otpInstructions.classList.toggle('hidden', !data.instructions && data.code !== 'DM_CLOSED');
    }
    if (inviteButton) {
      var invite = String(data.inviteUrl || '');
      if (/^https?:\/\//i.test(invite)) {
        inviteButton.href = invite;
        inviteButton.classList.remove('hidden');
        inviteButton.removeAttribute('aria-disabled');
      } else {
        inviteButton.removeAttribute('href');
        inviteButton.classList.add('hidden');
        inviteButton.setAttribute('aria-disabled', 'true');
      }
    }
    otpError.classList.remove('hidden');
  }

  function hideDmError() {
    if (otpError) otpError.classList.add('hidden');
    if (inviteButton) {
      inviteButton.classList.add('hidden');
      inviteButton.removeAttribute('href');
    }
  }

  function startResendCooldown(seconds) {
    if (!resendButton) return;
    if (state.timer) clearInterval(state.timer);
    var remaining = Math.max(0, Math.floor(Number(seconds) || 0));
    state.resendAt = Date.now() + remaining * 1000;
    function tick() {
      var left = Math.max(0, Math.ceil((state.resendAt - Date.now()) / 1000));
      if (left <= 0) {
        resendButton.disabled = false;
        resendButton.textContent = 'Resend code';
        if (state.timer) clearInterval(state.timer);
        state.timer = null;
        return;
      }
      resendButton.disabled = true;
      resendButton.textContent = 'Resend code in ' + left + 's';
    }
    tick();
    state.timer = setInterval(tick, 1000);
  }

  function clearOtp() {
    otpInputs.forEach(function (input) { input.value = ''; });
  }

  function otpValue() {
    return otpInputs.map(function (input) { return input.value.replace(/\D/g, ''); }).join('');
  }

  function focusOtp(index) {
    var input = otpInputs[Math.max(0, Math.min(otpInputs.length - 1, index))];
    if (input) {
      try { input.focus(); input.select(); } catch (e) {}
    }
  }

  function describeUser(user) {
    if (!user) return '';
    var name = user.globalName || user.username || user.discordUserId || '';
    return name ? 'Sending to ' + name + (user.username && user.globalName ? ' (@' + user.username + ')' : '') : '';
  }

  function openOtp(options) {
    setPasswordSheetOpen(true);
    var opts = options || {};
    state.kind = opts.kind || 'signup';
    state.pending = opts.pending || state.pending;
    Object.keys(panels).forEach(function (key) {
      if (panels[key]) panels[key].hidden = true;
    });
    if (discordPanel) discordPanel.hidden = true;
    if (otpPanel) {
      otpPanel.hidden = false;
      otpPanel.classList.add('is-active');
    }
    setActiveTab('otp');
    if (passwordHide) passwordHide.hidden = true;
    clearAlert();
    hideDmError();
    clearOtp();
    if (otpTitle) otpTitle.textContent = opts.title || 'Check your Discord DMs';
    if (otpSubtitle) otpSubtitle.textContent = opts.subtitle || 'We sent a 6-digit code to your Discord account.';
    if (otpResetFields) {
      otpResetFields.hidden = state.kind !== 'reset';
      otpResetFields.classList.toggle('hidden', state.kind !== 'reset');
    }
    if (otpUser) {
      var description = describeUser((state.pending && state.pending.discordUser) || null);
      otpUser.textContent = description;
      otpUser.hidden = !description;
    }
    if (opts.error) {
      showDmError(opts.error);
      startResendCooldown(0);
    } else {
      startResendCooldown(opts.resendAfter || 60);
    }
    setTimeout(function () { focusOtp(0); }, 40);
  }

  function closeOtp() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    state.kind = null;
    if (otpPanel) {
      otpPanel.hidden = true;
      otpPanel.classList.remove('is-active');
    }
  }

  async function submitSignup() {
    var discordId = (document.getElementById('su-discord') || {}).value || '';
    var username = (document.getElementById('su-username') || {}).value || '';
    var displayName = (document.getElementById('su-display') || {}).value || '';
    var password = (document.getElementById('su-password') || {}).value || '';
    var password2 = (document.getElementById('su-password2') || {}).value || '';
    if (!discordId.trim()) return setAlert('Enter your Discord User ID or username.');
    if (!username.trim()) return setAlert('Choose an app username.');
    if (password.length < 8) return setAlert('Password must be at least 8 characters.');
    if (password !== password2) return setAlert('Passwords do not match.');
    var payload = { discordId: discordId.trim(), username: username.trim(), displayName: displayName.trim(), password: password };
    var button = document.getElementById('su-submit');
    setBusy(button, true, 'Sending code...');
    clearAlert();
    try {
      var data = await request('/api/account/signup/request', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      openOtp({
        kind: 'signup',
        pending: { form: payload, discordUserId: data.discordUser && data.discordUser.discordUserId, discordUser: data.discordUser },
        title: 'Check your Discord DMs',
        subtitle: 'Enter the 6-digit code we sent to your Discord account.',
        resendAfter: data.resendAfterSeconds || 60
      });
    } catch (error) {
      if (error.data && (error.data.inviteUrl || error.data.code === 'DM_CLOSED')) {
        state.pending = { form: payload };
        openOtp({
          kind: 'signup',
          title: 'Discord DM not delivered',
          subtitle: 'Join the server or enable DMs, then resend your code.',
          error: error,
          resendAfter: 0
        });
      } else {
        setAlert(error.message);
      }
    } finally {
      setBusy(button, false);
    }
  }

  async function submitLogin() {
    var identifier = (document.getElementById('si-identifier') || {}).value || '';
    var password = (document.getElementById('si-password') || {}).value || '';
    if (!identifier.trim() || !password) return setAlert('Enter your username or Discord ID and password.');
    var button = document.getElementById('si-submit');
    setBusy(button, true, 'Signing in...');
    clearAlert();
    try {
      await request('/api/account/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password: password })
      });
      window.location.assign(getPostLoginTarget());
    } catch (error) {
      setAlert(error.message);
    } finally {
      setBusy(button, false);
    }
  }

  async function submitResetRequest() {
    var identifier = (document.getElementById('rp-discord') || {}).value || '';
    if (!identifier.trim()) return setAlert('Enter your Discord User ID or username.');
    var button = document.getElementById('rp-submit');
    setBusy(button, true, 'Sending code...');
    clearAlert();
    try {
      var data = await request('/api/account/reset/request', {
        method: 'POST',
        body: JSON.stringify({ discordId: identifier.trim() })
      });
      openOtp({
        kind: 'reset',
        pending: { identifier: identifier.trim(), discordUserId: data.discordUser && data.discordUser.discordUserId, discordUser: data.discordUser },
        title: 'Reset your password',
        subtitle: 'Enter the 6-digit reset code and choose a new password.',
        resendAfter: data.resendAfterSeconds || 60
      });
    } catch (error) {
      if (error.data && (error.data.inviteUrl || error.data.code === 'DM_CLOSED')) {
        state.pending = { identifier: identifier.trim() };
        openOtp({
          kind: 'reset',
          title: 'Discord DM not delivered',
          subtitle: 'Join the server or enable DMs, then resend your code.',
          error: error,
          resendAfter: 0
        });
      } else {
        setAlert(error.message);
      }
    } finally {
      setBusy(button, false);
    }
  }

  async function submitOtp() {
    var code = otpValue();
    if (!/^\d{6}$/.test(code)) return setAlert('Enter the 6-digit code from Discord.');
    if (!state.pending) return setAlert('Request a new code first.');
    var button = document.getElementById('otp-submit');
    setBusy(button, true, 'Verifying...');
    clearAlert();
    hideDmError();
    try {
      if (state.kind === 'reset') {
        var password = (document.getElementById('otp-new-password') || {}).value || '';
        var password2 = (document.getElementById('otp-new-password2') || {}).value || '';
        if (password.length < 8) throw new Error('New password must be at least 8 characters.');
        if (password !== password2) throw new Error('New passwords do not match.');
        await request('/api/account/reset/verify', {
          method: 'POST',
          body: JSON.stringify({
            discordUserId: state.pending.discordUserId,
            otp: code,
            password: password
          })
        });
      } else {
        await request('/api/account/signup/verify', {
          method: 'POST',
          body: JSON.stringify({ discordUserId: state.pending.discordUserId, otp: code })
        });
      }
      window.location.assign(getPostLoginTarget());
    } catch (error) {
      setAlert(error.message);
      clearOtp();
      focusOtp(0);
    } finally {
      setBusy(button, false);
    }
  }

  async function resendOtp() {
    if (!state.pending) return setAlert('Request a new code first.');
    if (resendButton && resendButton.disabled) return;
    if (resendButton) {
      resendButton.disabled = true;
      resendButton.textContent = 'Sending...';
    }
    hideDmError();
    try {
      var data;
      if (state.kind === 'reset') {
        data = await request('/api/account/reset/request', {
          method: 'POST',
          body: JSON.stringify({ discordId: state.pending.identifier })
        });
      } else {
        data = await request('/api/account/signup/request', {
          method: 'POST',
          body: JSON.stringify(state.pending.form)
        });
      }
      state.pending = Object.assign({}, state.pending, {
        discordUserId: data.discordUser && data.discordUser.discordUserId,
        discordUser: data.discordUser || state.pending.discordUser
      });
      clearOtp();
      startResendCooldown(data.resendAfterSeconds || 60);
      if (otpUser) {
        var description = describeUser(state.pending.discordUser);
        otpUser.textContent = description;
        otpUser.hidden = !description;
      }
      setAlert('A new code is on its way to your Discord DMs.', 'alert-success');
    } catch (error) {
      if (error.data && (error.data.inviteUrl || error.data.code === 'DM_CLOSED')) {
        showDmError(error);
      } else {
        setAlert(error.message);
      }
      startResendCooldown(0);
    }
  }

  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var name = tab.getAttribute('data-auth-tab');
      showPanel(name);
    });
  });

  var loginButton = document.getElementById('si-submit');
  if (loginButton) loginButton.addEventListener('click', submitLogin);
  var resetButton = document.getElementById('rp-submit');
  if (resetButton) resetButton.addEventListener('click', submitResetRequest);
  var otpButton = document.getElementById('otp-submit');
  if (otpButton) otpButton.addEventListener('click', submitOtp);
  if (resendButton) resendButton.addEventListener('click', resendOtp);

  if (passwordToggle) passwordToggle.addEventListener('click', function () {
    var open = passwordSheet ? passwordSheet.hidden : true;
    setPasswordSheetOpen(open, open);
  });
  if (passwordHide) passwordHide.addEventListener('click', function () {
    setPasswordSheetOpen(false);
    if (passwordToggle) { try { passwordToggle.focus(); } catch (e) {} }
  });
  if (passwordSheet) passwordSheet.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && otpPanel && otpPanel.hidden) {
      setPasswordSheetOpen(false);
      if (passwordToggle) { try { passwordToggle.focus(); } catch (e) {} }
    }
  });

  var forgotButton = document.getElementById('si-forgot');
  if (forgotButton) forgotButton.addEventListener('click', function () { showReset(true); });
  var resetBack = document.getElementById('rp-back');
  if (resetBack) resetBack.addEventListener('click', function () { showReset(false); });
  var otpBack = document.getElementById('otp-back');
  if (otpBack) {
    otpBack.addEventListener('click', function () {
      closeOtp();
      showPanel('signin');
      showReset(true);
      clearAlert();
    });
  }

  otpInputs.forEach(function (input, index) {
    input.addEventListener('input', function () {
      var digits = input.value.replace(/\D/g, '');
      input.value = digits.slice(0, 1);
      if (input.value) focusOtp(index + 1);
    });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Backspace' && !input.value) {
        event.preventDefault();
        focusOtp(index - 1);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        focusOtp(index - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        focusOtp(index + 1);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        submitOtp();
      }
    });
    input.addEventListener('paste', function (event) {
      var text = (event.clipboardData || window.clipboardData).getData('text') || '';
      var digits = text.replace(/\D/g, '').slice(0, otpInputs.length);
      if (!digits) return;
      event.preventDefault();
      otpInputs.forEach(function (box, boxIndex) { box.value = digits[boxIndex] || ''; });
      focusOtp(Math.min(digits.length, otpInputs.length - 1));
    });
  });

  if (alertDismiss) alertDismiss.addEventListener('click', clearAlert);

  var params = new URLSearchParams(window.location.search);
  if (params.get('tab') === 'signin') {
    showPanel('signin');
  }

  // Dev-only role bypass: the block is created only when the existing dev
  // detection endpoint reports devMode. Production markup has no bypass
  // controls at all.
  fetch('/api/dev/status', { credentials: 'same-origin' })
    .then(function (response) { return response.json(); })
    .then(function (data) {
      var section = document.getElementById('dev-login-section');
      if (!section) return;
      if (!data || !data.devMode) {
        section.innerHTML = '';
        section.style.display = 'none';
        return;
      }
      section.innerHTML =
        '<div class="dev-login-header"><i data-lucide="code" class="dev-icon"></i><span>Development Role Bypass</span></div>' +
        '<div class="dev-login-buttons">' +
          '<button type="button" class="dev-login-btn dev-login-member" data-role="member"><span>Member</span></button>' +
          '<button type="button" class="dev-login-btn dev-login-admin" data-role="server_admin"><span>Server admin</span></button>' +
          '<button type="button" class="dev-login-btn dev-login-owner" data-role="owner"><span>Owner</span></button>' +
        '</div>';
      section.style.display = 'block';
      refreshIcons();
    })
    .catch(function () {});
})();
