import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, initIcons } from '../core.js';
import { navigate, escHtml, getNavigationSignal } from '../app.js';
import { delegate } from '../js/delegated.js';

const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';



delegate('error', {
  'user.chat.avatar-fallback': (element) => { element.src = AVATAR_FALLBACK; },
});

var _typingTimeout = null;
var _skipTyping = null;

async function renderUserChat() {
  setLoading();


  const navSignal = getNavigationSignal();
  const data = await api('/api/user/chat/history');
  if (!data) return;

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

  $('page-content').innerHTML = `
    <div class="chat-container">
      <div class="chat-header">
        <div class="chat-bot-info">
          <div class="chat-avatar-large"><i data-lucide="bot"></i></div>
          <div>
            <div class="chat-bot-name">MoonStomper AI</div>
            <div class="chat-bot-status">
              <span class="status-dot online"></span>
              Online & ready to chat
            </div>
          </div>
        </div>
        <div style="display: flex; gap: 0.5rem; align-items: center;">
          <div class="model-select-wrapper">
            <select id="chat-model-select" class="wuxia-input-select" ${isContributor ? '' : 'disabled'}>
              ${isContributor ? '<option value="">Auto Selection</option>' : '<option value="">Auto (Contribute to Unlock)</option>'}
              ${models.map(m => `<option value="${escHtml(m)}" ${State.selectedModel === m ? 'selected' : ''}>${escHtml(getCleanModelName(m))}</option>`).join('')}
            </select>
          </div>
          <button id="clear-chat-btn" class="btn-clear-chat btn btn-secondary">
            <i data-lucide="trash-2" class="icon-sm"></i> Clear History
          </button>
        </div>
      </div>

      <div id="chat-messages" class="chat-messages" role="log" aria-live="polite" aria-relevant="additions" aria-label="Chat transcript">
        ${data.hasMore ? `<div class="chat-load-older"><button id="load-older-btn" class="btn btn-secondary btn-sm">Show older messages</button></div>` : ''}
        ${history.map(msg => renderMessageBubble(msg.role, msg.content, msg.timestamp)).join('')}
      </div>

      <form id="chat-input-form" class="chat-input-wrap">
        <input type="text" id="chat-input" placeholder="Message MoonStomper..." autocomplete="off" required />
        <button type="button" id="chat-stop-btn" class="chat-send-btn chat-stop-btn" title="Stop generating" style="display:none" aria-label="Stop generating">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>
        </button>
        <button type="submit" id="chat-submit-btn" class="chat-send-btn" title="Send Message" aria-label="Send message">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
        </button>
      </form>
    </div>
  `;


  $('clear-chat-btn').addEventListener('click', async () => {
    if (!(await showConfirmDialog('Are you sure you want to clear your chat history?'))) return;
    const res = await api('/api/user/chat/clear', { method: 'POST' });
    if (res && res.success) {
      $('chat-messages').innerHTML = '';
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


  const form = $('chat-input-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;


    input.value = '';


    appendBubble('user', text, Date.now());


    const typingId = appendTypingIndicator();
    scrollToBottom();



    input.disabled = true;
    $('chat-submit-btn').disabled = true;
    $('chat-submit-btn').style.display = 'none';
    const stopBtn = $('chat-stop-btn');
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



        body: JSON.stringify({ message: text, model: State.selectedModel || null, mode: 'chat' })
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
      input.disabled = false;
      $('chat-submit-btn').disabled = false;
      $('chat-submit-btn').style.display = '';
      stopBtn.style.display = 'none';
      input.focus();
      scrollToBottom();
      initIcons();
    }
  });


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
