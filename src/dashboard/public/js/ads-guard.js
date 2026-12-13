export const ADSENSE_CLIENT_ID = 'ca-pub-6333598799981403';
export const ADSENSE_SCRIPT_SRC = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT_ID}`;

export function isAdsExcludedRoute(baseRoute) {
  const route = String(baseRoute || '').split('?')[0].toLowerCase().replace(/^\/+/, '');
  if (!route) return false;
  if (route === 'user-chat' || route === 'chat' || route === 'wiki-admin' || route === 'messages' || route === 'wiki-mobile') {
    return true;
  }
  return route.startsWith('owner-') || route.startsWith('guild-') || route === 'manage' || route.startsWith('manage-');
}

export function isInAppContext() {
  try {
    if (typeof document !== 'undefined' && document.body?.classList?.contains('in-app')) return true;
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('app') === '1') return true;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('ms_app') === '1') return true;
  } catch {}
  return false;
}

export function clearInjectedAds(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('.google-auto-placed, ins.adsbygoogle').forEach((node) => {
    try { node.remove(); } catch {}
  });
}

export function ensureAdsenseScriptLoaded() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')) {
    return true;
  }
  const script = document.createElement('script');
  script.async = true;
  script.src = ADSENSE_SCRIPT_SRC;
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
  return true;
}

export function syncRouteAdsState({ baseRoute = '', adsEnabled = undefined, clearPageAds = false } = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return { allowed: false, excluded: true, adsDisabled: adsEnabled === false };
  }
  const inApp = isInAppContext();
  const excluded = isAdsExcludedRoute(baseRoute) || inApp;
  document.body.classList.toggle('ads-excluded', excluded);

  if (adsEnabled === false) {
    document.body.classList.add('ads-disabled');
  } else if (adsEnabled === true) {
    document.body.classList.remove('ads-disabled');
  }

  const pageContent = document.getElementById('page-content');
  if (pageContent) {
    pageContent.classList.toggle('google-anno-skip', excluded || adsEnabled === false);
    if (clearPageAds || excluded || adsEnabled === false) {
      clearInjectedAds(pageContent);
    }
  }

  if (adsEnabled === false || inApp) {
    clearInjectedAds(document);
    document.querySelectorAll('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]').forEach((s) => {
      try { s.remove(); } catch {}
    });
  } else if (adsEnabled === true && !excluded) {
    ensureAdsenseScriptLoaded();
  }

  return {
    allowed: adsEnabled !== false && !excluded,
    excluded,
    adsDisabled: adsEnabled === false
  };
}
