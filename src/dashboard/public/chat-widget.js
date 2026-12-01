(function () {
  let isOpen = false;
  let stagedImageBase64 = null;
  let stagedImageName = '';
  let activeEventSource = null;

  function isWikiPageActive() {
    if (document.body.classList.contains('is-wiki')) return true;
    if (document.body.dataset.page && document.body.dataset.page.toLowerCase().startsWith('wiki')) return true;
    const path = (window.location.pathname || '').toLowerCase();
    const hash = (window.location.hash || '').toLowerCase();
    if (path.startsWith('/wiki') || hash.startsWith('#wiki') || hash === '#wiki-admin') return true;
    if (window.State && typeof window.State.currentPage === 'string' && window.State.currentPage.toLowerCase().startsWith('wiki')) return true;
    return false;
  }

  function updateWidgetVisibility() {
    const isWiki = isWikiPageActive();
    const root = document.getElementById('ms-chat-widget-root');
    if (root) {
      root.style.display = isWiki ? 'block' : 'none';
      if (!isWiki && isOpen) {
        toggleChat(false);
      }
    }
  }

  function initChatWidget() {
    if (document.getElementById('ms-chat-widget-root')) return;

    const root = document.createElement('div');
    root.id = 'ms-chat-widget-root';

    root.innerHTML = `
      <!-- Floating Launcher Button -->
      <button class="ms-chat-launcher" id="ms-chat-launcher" title="Wiki Guide Finder & Spotlight" aria-label="Open Wiki Guide Finder" aria-expanded="false">
        <svg class="launcher-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
        <span class="ms-launcher-pulse"></span>
      </button>

      <!-- Floating Chat Window -->
      <div class="ms-chat-window" id="ms-chat-window" aria-label="MoonStomper Wiki Guide Finder" inert>
        <div class="ms-mobile-grabber"></div>

        <!-- Header -->
        <div class="ms-chat-header">
          <div class="ms-chat-header-info">
            <div class="ms-chat-header-avatar">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2 2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM4 11v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z"/></svg>
            </div>
            <div>
              <div class="ms-chat-header-title">Wiki Guide Finder</div>
              <div class="ms-chat-header-status">
                <span class="dot"></span> Ready to Spotlight Guides
              </div>
            </div>
          </div>
          <div class="ms-chat-header-actions">
            <button class="ms-chat-header-btn" id="ms-chat-clear" title="Clear History">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
            </button>
            <button class="ms-chat-header-btn" id="ms-chat-close" title="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>
          </div>
        </div>

        <!-- Messages Body -->
        <div class="ms-chat-messages" id="ms-chat-messages">
          <div class="ms-msg-row bot">
            <div class="ms-chat-avatar" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2 2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM4 11v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z"/></svg>
            </div>
            <div class="ms-msg-bubble">
              📖 <strong>Wiki Guide Navigator</strong><br>
              Type any question, weapon, stat, or mechanic (or upload gear screenshots) and I'll find and spotlight the exact Wiki guide section for you.
              <div class="ms-chat-suggestions">
                <button type="button" class="ms-chat-chip" data-prompt="Best beginner build">⚔️ Best beginner build</button>
                <button type="button" class="ms-chat-chip" data-prompt="Top weapons tier list">🗡️ Weapon tier list</button>
                <button type="button" class="ms-chat-chip" data-prompt="Best PvE gear sets">🛡️ Best PvE gear sets</button>
                <button type="button" class="ms-chat-chip" data-prompt="Inner Ways guide">🌀 Inner Ways guide</button>
              </div>
              <span class="ms-msg-time">Just now</span>
            </div>
          </div>
        </div>

        <!-- Staging for Attached Image -->
        <div class="ms-image-staging" id="ms-image-staging">
          <img class="ms-staging-thumb" id="ms-staging-thumb" src="" alt="Thumbnail" />
          <span class="ms-staging-name" id="ms-staging-name">image.png</span>
          <button class="ms-staging-remove" id="ms-staging-remove" title="Remove Attachment">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>

        <!-- Input Bar -->
        <form class="ms-chat-input-bar" id="ms-chat-form">
          <input type="file" id="ms-file-input" accept="image/*" style="display:none;" />
          <button type="button" class="ms-chat-attach-btn" id="ms-attach-btn" title="Upload Gear Screenshot">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>
          </button>
          <input type="text" class="ms-chat-input" id="ms-chat-input" placeholder="Search wiki guides, weapons, stats, boss..." autocomplete="off" />
          <button type="submit" class="ms-chat-send-btn" id="ms-send-btn" title="Find Section">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
          </button>
        </form>
      </div>
    `;

    document.body.appendChild(root);
    bindEvents();
    loadChatHistory();
    updateWidgetVisibility();


    window.addEventListener('hashchange', updateWidgetVisibility);
    window.addEventListener('popstate', updateWidgetVisibility);


    try {
      const observer = new MutationObserver(() => updateWidgetVisibility());
      observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-page'] });
    } catch (e) {}
  }


  function bindEvents() {
    const launcher = document.getElementById('ms-chat-launcher');
    const closeBtn = document.getElementById('ms-chat-close');
    const clearBtn = document.getElementById('ms-chat-clear');
    const form = document.getElementById('ms-chat-form');
    const input = document.getElementById('ms-chat-input');
    const attachBtn = document.getElementById('ms-attach-btn');
    const fileInput = document.getElementById('ms-file-input');
    const removeAttachBtn = document.getElementById('ms-staging-remove');

    launcher.addEventListener('click', toggleChat);
    closeBtn.addEventListener('click', () => toggleChat(false));


    clearBtn.addEventListener('click', async () => {
      if (confirm('Clear your chat history?')) {
        try {
          await fetch('/api/user/chat/clear', { method: 'POST' });
          const messagesContainer = document.getElementById('ms-chat-messages');
          messagesContainer.innerHTML = `
            <div class="ms-msg-row bot">
              <div class="ms-msg-bubble">
                ⚔️ Chat history cleared. How may I assist you today?
              </div>
            </div>
          `;
        } catch (e) {}
      }
    });


    attachBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      handleImageFile(file);
    });

    removeAttachBtn.addEventListener('click', clearStagedImage);


    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text && !stagedImageBase64) return;

      const userText = text;
      const attachedImg = stagedImageBase64;
      input.value = '';
      clearStagedImage();

      appendUserBubble(userText, attachedImg);
      await sendMessage(userText, attachedImg);
    });


    const messagesContainer = document.getElementById('ms-chat-messages');
    if (messagesContainer) {
      messagesContainer.addEventListener('click', (e) => {
        const chip = e.target.closest('.ms-chat-chip');
        if (chip) {
          e.preventDefault();
          e.stopPropagation();
          const prompt = chip.dataset.prompt || chip.textContent.trim();
          const input = document.getElementById('ms-chat-input');
          const form = document.getElementById('ms-chat-form');
          if (input && form) {
            input.value = prompt;
            input.focus();
            form.requestSubmit();
          }
          return;
        }
        const btn = e.target.closest('.ms-rcmd-btn');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const card = btn.closest('.ms-chat-rcmd-card');
        const pageSlug = btn.dataset.slug || card?.dataset.pageSlug || '';
        const sectionId = btn.dataset.section || card?.dataset.sectionId || '';
        const blockId = btn.dataset.block || card?.dataset.blockId || '';
        const title = btn.dataset.title || card?.querySelector('.ms-rcmd-section-title')?.textContent?.replace(/^📍\s*/, '') || '';
        jumpToWiki(pageSlug, sectionId, blockId, title);
      });
    }
  }




  async function jumpToWiki(pageSlug, sectionId, blockId, searchText) {
    if (!pageSlug) return;



    if (window.innerWidth <= 768) {

    }

    if (typeof window.wikiNavigateAndHighlight === 'function') {
      await window.wikiNavigateAndHighlight(pageSlug, sectionId, blockId, searchText);
    } else if (typeof window.wikiHubNavigate === 'function') {
      window.wikiHubNavigate(pageSlug);
    }
  }

  function handleImageFile(file) {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      stagedImageBase64 = e.target.result;
      stagedImageName = file.name;
      const staging = document.getElementById('ms-image-staging');
      const thumb = document.getElementById('ms-staging-thumb');
      const name = document.getElementById('ms-staging-name');

      thumb.src = stagedImageBase64;
      name.textContent = stagedImageName;
      staging.classList.add('active');
      document.getElementById('ms-chat-input').focus();
    };
    reader.readAsDataURL(file);
  }

  function clearStagedImage() {
    stagedImageBase64 = null;
    stagedImageName = '';
    const staging = document.getElementById('ms-image-staging');
    staging.classList.remove('active');
    document.getElementById('ms-file-input').value = '';
  }

  function toggleChat(forceState) {
    isOpen = typeof forceState === 'boolean' ? forceState : !isOpen;
    const windowEl = document.getElementById('ms-chat-window');
    const launcher = document.getElementById('ms-chat-launcher');

    if (isOpen) {
      windowEl.classList.add('is-open');
      launcher.classList.add('is-open');


      windowEl.removeAttribute('inert');
      windowEl.setAttribute('role', 'dialog');
      windowEl.setAttribute('aria-modal', 'true');
      launcher.setAttribute('aria-expanded', 'true');
      document.getElementById('ms-chat-input').focus();
      scrollToBottom();
    } else {
      windowEl.classList.remove('is-open');
      launcher.classList.remove('is-open');
      windowEl.removeAttribute('role');
      windowEl.removeAttribute('aria-modal');
      windowEl.setAttribute('inert', '');
      launcher.setAttribute('aria-expanded', 'false');
    }
  }

  function appendUserBubble(text, imageBase64) {
    const container = document.getElementById('ms-chat-messages');
    const row = document.createElement('div');
    row.className = 'ms-msg-row user';

    let imgHtml = imageBase64 ? `<img class="ms-msg-image-preview" src="${escapeHtml(imageBase64)}" alt="Uploaded Screenshot" />` : '';
    let textHtml = text ? `<div>${escapeHtml(text)}</div>` : '';

    row.innerHTML = `
      <div class="ms-msg-bubble">
        ${imgHtml}
        ${textHtml}
        <span class="ms-msg-time">Just now</span>
      </div>
    `;
    container.appendChild(row);
    scrollToBottom();
  }

  const BOT_AVATAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2 2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM4 11v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z"/></svg>';

  function appendBotTyping() {
    const container = document.getElementById('ms-chat-messages');
    const row = document.createElement('div');
    row.className = 'ms-msg-row bot';
    row.id = 'ms-current-typing-row';

    row.innerHTML = `
      <div class="ms-chat-avatar" aria-hidden="true">${BOT_AVATAR_SVG}</div>
      <div class="ms-msg-bubble">
        <div class="ms-typing-indicator">
          <span class="ms-typing-dot"></span>
          <span class="ms-typing-dot"></span>
          <span class="ms-typing-dot"></span>
        </div>
      </div>
    `;
    container.appendChild(row);
    scrollToBottom();
    return row;
  }

  async function sendMessage(text, imageBase64) {
    const typingRow = appendBotTyping();
    const sendBtn = document.getElementById('ms-send-btn');
    const input = document.getElementById('ms-chat-input');
    sendBtn.disabled = true;
    input.disabled = true;

    try {
      const response = await fetch('/api/user/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          image: imageBase64 || null,
          mode: 'wiki'
        })
      });

      if (!response.ok) {
        let errMsg = `Server returned ${response.status}`;
        try {
          const errData = await response.json();
          if (errData?.error) errMsg = errData.error;
        } catch {}
        throw new Error(errMsg);
      }



      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let accumulatedText = '';
      let bubbleEl = typingRow.querySelector('.ms-msg-bubble');
      let sseBuffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split('\n');
        sseBuffer = lines.pop();
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
              if (data.type === 'chunk') {
                accumulatedText += data.text;
                bubbleEl.innerHTML = renderBotReply(accumulatedText);
                scrollToBottom();
              } else if (data.type === 'done') {
                accumulatedText = data.reply || accumulatedText;
                bubbleEl.innerHTML = renderBotReply(accumulatedText) + '<span class="ms-msg-time">Just now</span>';
                scrollToBottom();
              } else if (data.type === 'error') {


                bubbleEl.innerHTML = accumulatedText
                  ? renderBotReply(accumulatedText) + `<br><em>⚠️ ${escapeHtml(data.error || 'Response was cut short. Please try again.')}</em>`
                  : `⚠️ <em>${escapeHtml(data.error || 'Inner energy disrupted. Please try again.')}</em>`;
                scrollToBottom();
              }
            } catch (e) {}
          }
        }
      }
    } catch (err) {
      if (typingRow) {
        const bubble = typingRow.querySelector('.ms-msg-bubble');
        bubble.innerHTML = `❌ <em>My inner energy is in turmoil... (${escapeHtml(err.message)})</em>`;
      }
    } finally {
      sendBtn.disabled = false;
      input.disabled = false;
      input.focus();
    }
  }

  async function loadChatHistory() {
    try {
      const res = await fetch('/api/user/chat/history');
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.history || data.history.length === 0) return;

      const container = document.getElementById('ms-chat-messages');
      container.innerHTML = '';

      for (const msg of data.history) {
        const row = document.createElement('div');
        row.className = `ms-msg-row ${msg.role === 'user' ? 'user' : 'bot'}`;
        row.innerHTML = msg.role === 'user'
          ? `<div class="ms-msg-bubble">${renderMarkdown(msg.content)}</div>`
          : `<div class="ms-chat-avatar" aria-hidden="true">${BOT_AVATAR_SVG}</div><div class="ms-msg-bubble">${renderBotReply(msg.content)}</div>`;
        container.appendChild(row);
      }
      scrollToBottom();
    } catch (e) {}
  }

  function cleanMessageContent(content) {
    if (!content) return '';
    return content
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/<think>[\s\S]*/gi, '')
      .replace(/^(?:Here(?:'s| is) (?:a )?thinking process:?|Thinking Process:|Thought Process:|Analyze User Input:)[\s\S]*?(?=\n\n(?:[1-9]\.|\#{1,4}\s|[A-Z][a-z]+:)|\n\n[A-Z0-9]|\n\n---|\Z)/i, '')
      .trim();
  }





  var RCMD_MARKER = '📍 **Recommended Wiki Guide Sections:**';
  function renderBotReply(content) {
    if (!content) return '';
    var s = String(content);





    var idx = s.lastIndexOf(RCMD_MARKER);
    if (idx === -1) return renderMarkdown(s);
    return renderMarkdown(s.slice(0, idx)) +
      '<div class="ms-chat-rcmd-wrap">' + sanitizeRcmdCards(s.slice(idx + RCMD_MARKER.length)) + '</div>';
  }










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

  function renderMarkdown(content) {
    if (!content) return '';
    const cleaned = cleanMessageContent(content);
    if (!cleaned) return '';



    return escapeHtml(cleaned)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function scrollToBottom() {
    const container = document.getElementById('ms-chat-messages');
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }


  window.MoonChat = {
    open: () => toggleChat(true),
    close: () => toggleChat(false),
    toggle: () => toggleChat(),
    jumpToWiki: jumpToWiki,
    init: initChatWidget
  };


  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChatWidget);
  } else {
    initChatWidget();
  }
})();
