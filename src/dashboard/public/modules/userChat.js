import { State, $, toast, api, setLoading, resolveUserNames, UserNamesCache, initIcons, showDestructiveConfirm } from '../core.js';
import { navigate, escHtml, getNavigationSignal } from '../app.js';
import { delegate } from '../js/delegated.js';

const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';



delegate('error', {
  'user.chat.avatar-fallback': (element) => { element.src = AVATAR_FALLBACK; },
});

var _typingTimeout = null;
var _skipTyping = null;

// C4 (A10): the assistant renders either as the standalone /user-chat page
// or inline inside the Chat shell (Chat > Assistant). The floating
// Wiki Guide Finder launcher is retired; its wiki-guide search lives in
// the assistant mode select and ?q= deep link, and /api/user/chat* is unchanged.
async function renderUserChat(target, options = {}) {
  const host = target && target.nodeType === 1 ? target : null;
  if (host) {
    host.innerHTML = '<p class="help" role="status">Loading AI assistant...</p>';
  } else {
    setLoading();
  }

  const navSignal = getNavigationSignal();
  const data = await api('/api/user/chat/history');
  if (!data) {
    if (host) host.innerHTML = '<p class="help" role="alert">The AI assistant could not load. Please retry.</p>';
    return;
  }

  const history = data.history || [];
  const models = data.models || [];
  const isContributor = data.isContributor;

  function getCleanModelName(modelId) {
    if (modelId.includes('llama-3.1-8b')) return 'Llama 3.1 8B';
    if (modelId.includes('llama-3.3-70b')) return 'Llama 3.3 70B';
    if (modelId.includes('qwen3-32b')) return 'Qwen 3 32B';
    if (modelId.includes('allam-2-7b')) return 'Allam 2 7B';
    if (modelId.includes('gpt-oss-120b')) return 'GPT-OSS 120B';
    if (modelId.includes('gpt-oss-20b')) return 'GPT-OSS 20B';
    return modelId.split('/').pop();
  }


  const idsToResolve = [];
  if (State.user && State.user.userId) {
    idsToResolve.push(State.user.userId);
  }
  const mentionRegex = /<@!?(\d+)>/g;
  for (const msg of history) {
    const matches = msg.content.matchAll(mentionRegex);
    for (const m of matches) {
      idsToResolve.push(m[1]);
    }
  }
  await resolveUserNames(idsToResolve);


  if (navSignal?.aborted) return;

  const root = host || $('page-content');
  if (!root) return;
  const hasHistory = history.length > 0;
  const suggestions = ['Best beginner build', 'Top weapons tier list', 'Best PvE gear sets', 'Inner Ways guide'];

  root.innerHTML = `
    <div class="chat-container${host ? ' chat-container-inline' : ''}">
      <div class="chat-header">
        <div class="chat-bot-info">
          <div class="chat-avatar-large"><i data-lucide="bot"></i></div>
          <div>
            <div class="chat-bot-name">AI assistant</div>
            <div class="chat-bot-status">
              <span class="status-dot online"></span>
              Online & ready to chat
            </div>
          </div>
        </div>
        <div class="chat-header-actions">
          <div class="model-select-wrapper">
            <label class="sr-only" for="chat-model-select">Model</label>
            <select id="chat-model-select" class="wuxia-input-select" ${isContributor ? '' : 'disabled'} title="${isContributor ? 'Choose a model' : 'Contribute to unlock model selection'}">
              ${isContributor ? '<option value="">Auto Selection</option>' : '<option value="">Auto (Contribute to Unlock)</option>'}
              ${models.map(m => `<option value="${escHtml(m)}" ${State.selectedModel === m ? 'selected' : ''}>${escHtml(getCleanModelName(m))}</option>`).join('')}
            </select>
            ${isContributor ? '' : '<span class="help muted" style="font-size:var(--fs-80)">Contribute to unlock model selection</span>'}
          </div>
          <button type="button" id="chat-memories-btn" class="btn btn-secondary btn-sm" title="Open AI assistant memories">
            <i data-lucide="brain" class="icon-sm"></i> Memories
          </button>
          <button type="button" id="chat-regenerate-btn" class="btn btn-secondary btn-sm" title="Generate the last answer again">
            <i data-lucide="refresh-cw" class="icon-sm"></i> Regenerate
          </button>
          <button type="button" id="clear-chat-btn" class="btn-clear-chat btn btn-ghost btn-sm" aria-label="Clear history" title="Clear history">
            <i data-lucide="trash-2" class="icon-sm"></i> Clear history
          </button>
        </div>
      </div>

      <div id="chat-messages" class="chat-messages" role="log" aria-live="polite" aria-relevant="additions" aria-label="Chat transcript">
        ${data.hasMore ? `<div class="chat-load-older"><button id="load-older-btn" class="btn btn-secondary btn-sm">Show older messages</button></div>` : ''}
        ${hasHistory ? history.map(msg => renderMessageBubble(msg.role, msg.content, msg.timestamp)).join('') : `
          <div class="chat-empty-state">
            <h2>Start your first chat</h2>
            <p class="muted">Ask anything about guild life, builds or the wiki. Pick a suggested question or type your own below.</p>
            <div class="chat-suggestions">
              ${suggestions.map(p => `<button type="button" class="btn btn-secondary btn-sm" data-chat-suggestion="${escHtml(p)}">${escHtml(p)}</button>`).join('')}
            </div>
          </div>`}
      </div>

      <form id="chat-input-form" class="chat-input-wrap">
        <label class="sr-only" for="chat-mode-select">AI assistant mode</label>
        <select id="chat-mode-select" class="wuxia-input-select" aria-label="AI assistant mode">
          <option value="chat">Chat</option>
          <option value="wiki">Wiki guide search</option>
        </select>
        <label class="sr-only" for="chat-input">Message AI assistant</label>
        <input type="text" id="chat-input" placeholder="Message AI assistant..." autocomplete="off" required />
        <button type="button" id="chat-stop-btn" class="chat-send-btn chat-stop-btn" title="Stop generating" style="display:none" aria-label="Stop generating">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>
        </button>
        <button type="submit" id="chat-submit-btn" class="chat-send-btn" title="Send Message" aria-label="Send message">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
        </button>
      </form>
    </div>
  `;



  let busy = false;
  let lastUserPrompt = '';
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'user') { lastUserPrompt = history[i].content || ''; break; }
  }
  const regenerateBtn = $('chat-regenerate-btn');
  function syncRegenerate() {
    if (regenerateBtn) regenerateBtn.disabled = busy || !lastUserPrompt;
  }
  syncRegenerate();

  $('chat-memories-btn')?.addEventListener('click', () => navigate('user-memory'));

  $('clear-chat-btn').addEventListener('click', async () => {
    const count = history.length;
    const confirmed = await showDestructiveConfirm({
      title: 'Clear all history?',
      bodyText: count
        ? `Your ${count} past assistant chats will be deleted and the assistant will forget what it learned from them. This cannot be restored.`
        : 'Your assistant history will be deleted. This cannot be restored.',
      losses: ['Chat history', 'What the assistant remembers from these chats'],
      confirmLabel: 'Clear history',
    });
    if (!confirmed) return;
    const res = await api('/api/user/chat/clear', { method: 'POST' });
    if (res && res.success) {
      const container = $('chat-messages');
      if (container) container.innerHTML = '';
      history.length = 0;
      lastUserPrompt = '';
      syncRegenerate();
      toast('Chat history cleared', 'success');
    }
  });



  const loadOlderBtn = $('load-older-btn');
  if (loadOlderBtn) {
    loadOlderBtn.addEventListener('click', async () => {
      const container = $('chat-messages');
      loadOlderBtn.disabled = true;
      loadOlderBtn.textContent = 'Loading...';
      try {
        const oldest = history.length ? history[0].timestamp : Date.now();
        const older = await api(`/api/user/chat/history?before=${oldest}&limit=100`);
        if (older && older.history && older.history.length) {
          const prevHeight = container.scrollHeight;
          const frag = document.createElement('div');
          frag.innerHTML = older.history.map(msg => renderMessageBubble(msg.role, msg.content, msg.timestamp)).join('');
          const loader = container.querySelector('.chat-load-older');
          while (frag.firstChild) container.insertBefore(frag.firstChild, loader ? loader.nextSibling : container.firstChild);
          history.unshift(...older.history);
          if (!older.hasMore && loader) loader.remove();
          else { loadOlderBtn.disabled = false; loadOlderBtn.textContent = 'Show older messages'; }
          container.scrollTop = container.scrollHeight - prevHeight;
          initIcons();
        } else {
          const loader = container ? container.querySelector('.chat-load-older') : null;
          if (loader) loader.remove();
        }
      } catch {
        loadOlderBtn.disabled = false;
        loadOlderBtn.textContent = 'Show older messages';
      }
    });
  }


  const select = $('chat-model-select');
  if (select) {
    select.addEventListener('change', (e) => {
      State.selectedModel = e.target.value;
      toast(`Switched model to: ${e.target.value ? getCleanModelName(e.target.value) : 'Auto Selection'}`, 'info');
    });
  }


  const chatMessagesEl = $('chat-messages');
  if (chatMessagesEl) {
    chatMessagesEl.addEventListener('click', async (e) => {
      const suggestion = e.target.closest('[data-chat-suggestion]');
      if (suggestion) {
        e.preventDefault();
        runPrompt(suggestion.dataset.chatSuggestion || suggestion.textContent.trim(), { mode: 'wiki', appendUser: true });
        return;
      }
      const btn = e.target.closest('.ms-rcmd-btn');
      if (!btn) return;
      e.preventDefault();
      const card = btn.closest('.ms-chat-rcmd-card');
      const pageSlug = btn.dataset.slug || card?.dataset.pageSlug || '';
      const sectionId = btn.dataset.section || card?.dataset.sectionId || '';
      const blockId = btn.dataset.block || card?.dataset.blockId || '';
      const title = btn.dataset.title || '';
      navigate('wiki');
      setTimeout(() => {
        if (typeof window.wikiNavigateAndHighlight === 'function') {
          window.wikiNavigateAndHighlight(pageSlug, sectionId, blockId, title);
        }
      }, 150);
    });
  }

  regenerateBtn?.addEventListener('click', () => {
    if (lastUserPrompt) runPrompt(lastUserPrompt, { mode: 'chat', appendUser: false });
  });

  const form = $('chat-input-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;
    const mode = $('chat-mode-select')?.value === 'wiki' ? 'wiki' : 'chat';
    input.value = '';
    runPrompt(text, { mode, appendUser: true });
  });

  async function runPrompt(text, { mode = 'chat', appendUser = true } = {}) {
    if (!text || busy) return;
    busy = true;
    syncRegenerate();
    lastUserPrompt = text;

    if (appendUser) appendBubble('user', text, Date.now());

    const typingId = appendTypingIndicator();
    scrollToBottom();

    const input = $('chat-input');
    const submitBtn = $('chat-submit-btn');
    const stopBtn = $('chat-stop-btn');
    input.disabled = true;
    submitBtn.disabled = true;
    submitBtn.style.display = 'none';
    stopBtn.style.display = '';
    const aborter = new AbortController();
    let stoppedByUser = false;

    const navSignal = getNavigationSignal();
    const abortOnNavigate = () => { stoppedByUser = true; aborter.abort(); };
    if (navSignal) navSignal.addEventListener('abort', abortOnNavigate, { once: true });
    stopBtn.onclick = () => { stoppedByUser = true; aborter.abort(); };

    let assistantBubbleId = null;
    let assistantBodyEl = null;
    let fullReply = '';

    try {
      const response = await fetch('/api/user/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: aborter.signal,
        body: JSON.stringify({ message: text, model: State.selectedModel || null, mode })
      });

      if (!response.ok) {
        removeTypingIndicator(typingId);
        appendBubble('system-error', 'Failed to get response from AI. Please try again.', Date.now());
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(trimmed.slice(6));

            if (data.type === 'chunk') {
              if (!assistantBubbleId) {
                removeTypingIndicator(typingId);
                assistantBubbleId = appendStreamBubble('assistant', Date.now());
                const bubbleRow = $(assistantBubbleId);
                if (bubbleRow) {
                  assistantBodyEl = bubbleRow.querySelector('.msg-body');
                }
              }
              fullReply += data.text;
              if (assistantBodyEl) {
                assistantBodyEl.innerHTML = renderAssistantContent(fullReply);
              }
              scrollToBottom();
            } else if (data.type === 'done') {
              const finalHtml = renderAssistantContent(data.reply || fullReply) +
                (data.modelUsed ? `<div class="model-badge">Generated via ${escHtml(data.modelUsed)}</div>` : '');
              finalizeStreamBubble(assistantBubbleId, assistantBodyEl, finalHtml);
            } else if (data.type === 'error') {
              if (!assistantBubbleId) {
                removeTypingIndicator(typingId);
                appendBubble('system-error', data.error || 'AI generation error.', Date.now());
              } else if (assistantBodyEl) {
                finalizeStreamBubble(assistantBubbleId, assistantBodyEl,
                  renderAssistantContent(fullReply) + `<div class="model-badge">${escHtml(data.error || 'Response was cut short. Please try again.')}</div>`);
              }
            }
          } catch {}
        }
      }

      const streamRow = assistantBubbleId ? $(assistantBubbleId) : null;
      if (streamRow && streamRow.hasAttribute('aria-busy')) {
        finalizeStreamBubble(assistantBubbleId, assistantBodyEl, renderAssistantContent(fullReply));
      }

      if (!assistantBubbleId) {
        removeTypingIndicator(typingId);
        if (fullReply) {
          appendBubble('assistant', fullReply, Date.now());
        } else {
          appendBubble('system-error', 'Empty response from AI.', Date.now());
        }
      }
    } catch (err) {
      removeTypingIndicator(typingId);
      if (stoppedByUser || err?.name === 'AbortError') {
        if (assistantBubbleId && assistantBodyEl && fullReply) {
          finalizeStreamBubble(assistantBubbleId, assistantBodyEl,
            renderAssistantContent(fullReply) + `<div class="model-badge">Stopped — your message was saved, send again to continue.</div>`);
        } else {
          if (assistantBubbleId) { const row = $(assistantBubbleId); if (row) row.remove(); }
          appendBubble('system-error', '⏹️ Generation stopped. Your message was saved — send again whenever ready.', Date.now());
        }
      } else {
        appendBubble('system-error', 'Network error. Failed to send message.', Date.now());
      }
    } finally {
      if (navSignal) navSignal.removeEventListener('abort', abortOnNavigate);
      busy = false;
      input.disabled = false;
      submitBtn.disabled = false;
      submitBtn.style.display = '';
      stopBtn.style.display = 'none';
      input.focus();
      syncRegenerate();
      scrollToBottom();
      initIcons();
    }
  }


  const initialQuery = typeof options.initialQuery === 'string' ? options.initialQuery.trim() : '';
  if (initialQuery) {
    const modeSelect = $('chat-mode-select');
    if (modeSelect) modeSelect.value = 'wiki';
    setTimeout(() => runPrompt(initialQuery, { mode: 'wiki', appendUser: true }), 0);
  }

  scrollToBottom();
  initIcons();
  restickScrollToBottom();
}

function formatChatContent(content) {
  if (!content) return '';
  let cleaned = content
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*/gi, '')
    .replace(/^(?:Here(?:'s| is) (?:a )?thinking process:?|Thinking Process:|Thought Process:|Analyze User Input:)[\s\S]*?(?=\n\n(?:[1-9]\.|\#{1,4}\s|[A-Z][a-z]+:)|\n\n[A-Z0-9]|\n\n---|\Z)/i, '')
    .trim();

  let escaped = escHtml(cleaned)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br/>');


  escaped = escaped.replace(/&lt;@!?(\d+)&gt;/g, (match, id) => {
    const name = UserNamesCache[id];
    return name ? `<span class="mention-tag">@${escHtml(name)}</span>` : `<span class="mention-tag">@${id}</span>`;
  });

  return escaped;
}

var RCMD_MARKER = '**Recommended wiki guide sections:**';











var RCMD_ALLOWED_TAGS = { DIV: 1, SPAN: 1, P: 1, STRONG: 1, EM: 1, BR: 1, SMALL: 1, CODE: 1, A: 1, BUTTON: 1 };
// Where a recommendation card leads. Read back as plain text only.
var RCMD_ALLOWED_DATA = ['data-slug', 'data-section', 'data-block', 'data-title', 'data-page-slug', 'data-section-id', 'data-block-id'];
var RCMD_ALLOWED_CLASS = /^[\w\s-]*$/;

function sanitizeRcmdCards(html) {
  if (!html) return '';
  var holder;
  try {
    holder = document.createElement('div');
  } catch {
    return '';
  }
  holder.innerHTML = String(html);

  var out = document.createElement('div');
  var walk = (src, dstParent) => {
    var nodes = Array.prototype.slice.call(src.childNodes);
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.nodeType === 3) {
        dstParent.appendChild(document.createTextNode(node.nodeValue));
        continue;
      }
      if (node.nodeType !== 1) continue;
      var tag = node.tagName ? node.tagName.toUpperCase() : '';
      if (!RCMD_ALLOWED_TAGS[tag]) {
        walk(node, dstParent);
        continue;
      }
      var el = document.createElement(tag.toLowerCase());
      var cls = node.getAttribute ? node.getAttribute('class') : null;
      if (tag !== 'A' && cls && RCMD_ALLOWED_CLASS.test(cls)) el.setAttribute('class', cls);
      for (var d = 0; d < RCMD_ALLOWED_DATA.length; d++) {
        var value = node.getAttribute(RCMD_ALLOWED_DATA[d]);
        if (value) el.setAttribute(RCMD_ALLOWED_DATA[d], value.slice(0, 200));
      }
      if (tag === 'A') {
        var href = node.getAttribute('href') || '';


        if (/^https?:\/\//i.test(href)) {
          el.setAttribute('href', href);
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        }
      }
      walk(node, el);
      dstParent.appendChild(el);
    }
  };
  walk(holder, out);
  return out.innerHTML;
}

function renderAssistantContent(content) {
  if (!content) return '';
  var s = String(content);
  var idx = s.lastIndexOf(RCMD_MARKER);
  if (idx === -1) return formatChatContent(s);
  return formatChatContent(s.slice(0, idx)) +
    '<div class="ms-chat-rcmd-wrap">' + sanitizeRcmdCards(s.slice(idx + RCMD_MARKER.length)) + '</div>';
}

function renderMessageBubble(role, content, timestamp) {
  const isUser = role === 'user';
  const name = isUser ? 'You' : 'MoonStomper';
  const avatar = isUser ? State.user.avatar : null;
  const timeStr = timestamp ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const bubbleClass = isUser ? 'user-message' : 'bot-message';

  const formattedContent = isUser ? formatChatContent(content) : renderAssistantContent(content);

  return `
    <div class="chat-message-row ${isUser ? 'row-user' : 'row-bot'}">
      ${!isUser ? `<div class="msg-avatar accent"><i data-lucide="bot"></i></div>` : ''}
      <div class="chat-message ${bubbleClass}">
        <div class="msg-header">
          <span class="msg-author">${escHtml(name)}</span>
          <span class="msg-time">${timeStr}</span>
        </div>
        <div class="msg-body">${formattedContent}</div>
      </div>
      ${isUser ? `<img src="${escHtml(avatar || '')}" class="msg-avatar" alt="You" data-error="user.chat.avatar-fallback" />` : ''}
    </div>
  `;
}

function appendStreamBubble(role, timestamp) {
  const container = $('chat-messages');
  if (!container) return null;

  const id = 'stream-msg-' + Date.now();
  const div = document.createElement('div');
  div.id = id;




  div.setAttribute('aria-live', 'off');
  div.setAttribute('aria-busy', 'true');
  const name = 'MoonStomper';
  const timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  div.className = 'chat-message-row row-bot';
  div.innerHTML = `
    <div class="msg-avatar accent"><i data-lucide="bot"></i></div>
    <div class="chat-message bot-message">
      <div class="msg-header">
        <span class="msg-author">${escHtml(name)}</span>
        <span class="msg-time">${timeStr}</span>
      </div>
      <div class="msg-body"></div>
    </div>
  `;
  container.appendChild(div);
  initIcons();
  return id;
}




function finalizeStreamBubble(id, bodyEl, html) {
  const row = id ? $(id) : null;
  if (row) {
    row.removeAttribute('aria-live');
    row.removeAttribute('aria-busy');
  }
  if (bodyEl) bodyEl.innerHTML = html;
}

function appendBubble(role, content, timestamp, modelUsed = '') {
  const container = $('chat-messages');
  if (!container) return;

  const div = document.createElement('div');
  const isUser = role === 'user';
  const name = isUser ? 'You' : 'MoonStomper';
  const avatar = isUser ? State.user.avatar : null;
  const timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const bubbleClass = isUser ? 'user-message' : role === 'system-error' ? 'error-message' : 'bot-message';

  let formattedContent = (role === 'user' || role === 'system-error') ? formatChatContent(content) : renderAssistantContent(content);

  if (modelUsed && !isUser) {
    formattedContent += `<div class="model-badge">Generated via ${escHtml(modelUsed)}</div>`;
  }

  div.className = `chat-message-row ${isUser ? 'row-user' : 'row-bot'}`;
  div.innerHTML = `
    ${!isUser ? `<div class="msg-avatar accent"><i data-lucide="bot"></i></div>` : ''}
    <div class="chat-message ${bubbleClass}">
      <div class="msg-header">
        <span class="msg-author">${escHtml(name)}</span>
        <span class="msg-time">${timeStr}</span>
      </div>
      <div class="msg-body">${formattedContent}</div>
    </div>
    ${isUser ? `<img src="${escHtml(avatar || '')}" class="msg-avatar" alt="You" data-error="user.chat.avatar-fallback" />` : ''}
  `;
  container.appendChild(div);
  initIcons();
}

function appendTypingIndicator() {
  const container = $('chat-messages');
  if (!container) return;
  const id = 'typing-' + Date.now();
  const div = document.createElement('div');
  div.id = id;
  div.className = 'chat-message-row row-bot';

  div.setAttribute('aria-hidden', 'true');
  div.innerHTML = `
    <div class="msg-avatar accent"><i data-lucide="bot"></i></div>
    <div class="chat-message bot-message typing">
      <div class="msg-header">
        <span class="msg-author">MoonStomper</span>
      </div>
      <div class="msg-body">
        <div class="typing-dots">
          <span></span><span></span><span></span>
        </div>
      </div>
    </div>
  `;
  container.appendChild(div);
  initIcons();
  return id;
}

function removeTypingIndicator(id) {
  const el = $(id);
  if (el) el.remove();
}

function scrollToBottom() {
  const c = $('chat-messages');
  if (c) c.scrollTop = c.scrollHeight;
}

function isNearBottom(c, threshold = 160) {
  return !c || (c.scrollHeight - c.clientHeight - c.scrollTop <= threshold);
}

function restickScrollToBottom() {
  const container = $('chat-messages');
  if (!container || !isNearBottom(container)) return;
  const stick = () => {
    const el = $('chat-messages');
    if (el && isNearBottom(el, 300)) el.scrollTop = el.scrollHeight;
  };
  requestAnimationFrame(() => requestAnimationFrame(stick));
  container.querySelectorAll('img').forEach((img) => {
    if (img.complete) return;
    img.addEventListener('load', stick, { once: true });
    img.addEventListener('error', stick, { once: true });
  });
  window.addEventListener('load', stick, { once: true });
}

export { renderUserChat };
