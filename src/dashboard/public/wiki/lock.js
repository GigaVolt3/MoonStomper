import { getActiveWikiPage } from './state.js';
import { api, toast } from './context.js';
import { wikiLoadPageContent } from './page-loader.js';

window.wikiToggleLock = async function(pageId, lock) {
  const res = await api('/api/wiki/pages/' + pageId + '/lock', {
    method: 'POST',
    body: JSON.stringify({ locked: lock })
  });
  if (res?.success) {
    toast(lock ? 'Page locked.' : 'Page unlocked.', 'info');
    const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
    if (page) wikiLoadPageContent(page);
  } else {
    toast(res?.error || 'Failed to toggle lock', 'error');
  }
};

window.wikiTogglePin = async function(pageId, pin) {
  const res = await api('/api/wiki/pages/' + pageId + '/pin', {
    method: 'POST',
    body: JSON.stringify({ pinned: pin })
  });
  if (res?.success) {
    toast(pin ? 'Page pinned.' : 'Page unpinned.', 'info');
    const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
    if (page) wikiLoadPageContent(page);
    if (window.renderWiki) window.renderWiki();
  } else {
    toast(res?.error || 'Failed to toggle pin', 'error');
  }
};

window.wikiDismissNeedsUpdate = async function(pageId) {
  await api('/api/wiki/pages/' + pageId + '/needs-update', {
    method: 'POST',
    body: JSON.stringify({ needs_update: false })
  });
  const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
  if (page) wikiLoadPageContent(page);
};

window.wikiToggleNeedsUpdate = async function(pageId) {
  await api('/api/wiki/pages/' + pageId + '/needs-update', {
    method: 'POST',
    body: JSON.stringify({ needs_update: true })
  });
  const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
  if (page) wikiLoadPageContent(page);
};

window.wikiTogglePublish = async function(pageId, status) {
  const res = await api('/api/wiki/pages/' + pageId + '/status', {
    method: 'POST',
    body: JSON.stringify({ status: status })
  });
  if (res?.success) {
    toast(status === 'published' ? 'Page published!' : 'Page unpublished to draft.', 'success');
    const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
    if (page) {
      wikiLoadPageContent(page);
      if (window.renderWiki) window.renderWiki();
    }
  } else {
    toast(res?.error || 'Failed to update status', 'error');
  }
};
