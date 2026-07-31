import { State, $, el, fmt, ago, fmtUptime, fmtBytes, showModal, showConfirmDialog, closeModal, toast, api, setLoading, badge, resolveUserNames, UserNamesCache, syncHUD, initIcons } from '../core.js';
import { navigate, escHtml } from '../app.js';
import { renderUserGame } from './userGame.js';

var _typingTimeout = null;
var _skipTyping = null;

async function renderUserChat() {
  setLoading();
  // Sync global player HUD
  syncHUD();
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

  // Extract and resolve mentions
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

  $('page-content').innerHTML = `
    <div class="chat-container">
      <div class="chat-header">
        <div class="chat-bot-info">
          <div class="chat-avatar-large" style="display:flex;align-items:center;justify-content:center;width:48px;height:48px;background:var(--bg-surface);border-radius:50%;border:2px solid var(--border-light);box-shadow:var(--shadow-md);"><i data-lucide="bot" style="width:24px;height:24px;color:var(--accent);"></i></div>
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
            <select id="chat-model-select" class="wuxia-input-select" style="padding: 0.35rem 0.65rem; font-size: 0.8rem; background: var(--bg-overlay); border: 1px solid var(--border); border-radius: var(--radius-sm); color: var(--text-primary);" ${isContributor ? '' : 'disabled'}>
              ${isContributor ? '<option value="">Auto Selection</option>' : '<option value="">🔒 Auto (Contribute to Unlock)</option>'}
              ${models.map(m => `<option value="${m}" ${State.selectedModel === m ? 'selected' : ''}>${getCleanModelName(m)}</option>`).join('')}
            </select>
          </div>
          <button id="clear-chat-btn" class="btn-clear-chat btn btn-secondary" style="padding: 0.4rem 0.8rem; font-size: 0.82rem;">
            <i data-lucide="trash-2" style="width:14px;height:14px"></i> Clear History
          </button>
        </div>
      </div>
      
      <div id="chat-messages" class="chat-messages">
        ${history.map(msg => renderMessageBubble(msg.role, msg.content, msg.timestamp)).join('')}
      </div>

      <form id="chat-input-form" class="chat-input-wrap">
        <input type="text" id="chat-input" placeholder="Message MoonStomper..." autocomplete="off" required />
        <button type="submit" id="chat-submit-btn" class="chat-send-btn" title="Send Message">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
        </button>
      </form>
    </div>
  `;

  // Bind clear history
  $('clear-chat-btn').addEventListener('click', async () => {
    if (!(await showConfirmDialog('Are you sure you want to clear your chat history?'))) return;
    const res = await api('/api/user/chat/clear', { method: 'POST' });
    if (res && res.success) {
      $('chat-messages').innerHTML = '';
      toast('Chat history cleared!', 'success');
    }
  });

  // Bind model select change
  const select = $('chat-model-select');
  if (select) {
    select.addEventListener('change', (e) => {
      State.selectedModel = e.target.value;
      toast(`Switched model to: ${e.target.value ? getCleanModelName(e.target.value) : 'Auto Selection'}`, 'info');
    });
  }

  // Bind submit
  const form = $('chat-input-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;

    // Clear input
    input.value = '';
    
    // Append user message bubble
    appendBubble('user', text, Date.now());
    
    // Append typing indicator
    const typingId = appendTypingIndicator();
    scrollToBottom();

    // Disable input/btn
    input.disabled = true;
    $('chat-submit-btn').disabled = true;

    let assistantBubbleId = null;
    let assistantBodyEl = null;
    let fullReply = '';

    try {
      const response = await fetch('/api/user/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, model: State.selectedModel || null })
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
                assistantBodyEl.innerHTML = formatChatContent(fullReply);
              }
              scrollToBottom();
            } else if (data.type === 'done') {
              if (assistantBodyEl && data.modelUsed) {
                assistantBodyEl.innerHTML = formatChatContent(data.reply || fullReply) + `<div class="model-badge">Generated via ${escHtml(data.modelUsed)}</div>`;
              }
            } else if (data.type === 'error') {
              if (!assistantBubbleId) {
                removeTypingIndicator(typingId);
                appendBubble('system-error', data.error || 'AI generation error.', Date.now());
              }
            }
          } catch (err) {}
        }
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
      appendBubble('system-error', 'Network error. Failed to send message.', Date.now());
    } finally {
      input.disabled = false;
      $('chat-submit-btn').disabled = false;
      input.focus();
      scrollToBottom();
      initIcons();
    }
  });

  // Scroll to bottom initial
  scrollToBottom();
  initIcons();
}

function formatChatContent(content) {
  let escaped = escHtml(content)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br/>');

  // Replace user mentions like &lt;@!?(\d+)&gt;
  escaped = escaped.replace(/&lt;@!?(\d+)&gt;/g, (match, id) => {
    const name = UserNamesCache[id];
    return name ? `<span class="mention-tag">@${escHtml(name)}</span>` : `<span class="mention-tag">@${id}</span>`;
  });

  return escaped;
}

function renderMessageBubble(role, content, timestamp) {
  const isUser = role === 'user';
  const name = isUser ? 'You' : 'MoonStomper';
  const avatar = isUser ? State.user.avatar : null;
  const timeStr = timestamp ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const bubbleClass = isUser ? 'user-message' : 'bot-message';
  
  const formattedContent = formatChatContent(content);

  return `
    <div class="chat-message-row ${isUser ? 'row-user' : 'row-bot'}">
      ${!isUser ? `<div class="msg-avatar" style="color:var(--accent);"><i data-lucide="bot"></i></div>` : ''}
      <div class="chat-message ${bubbleClass}">
        <div class="msg-header">
          <span class="msg-author">${name}</span>
          <span class="msg-time">${timeStr}</span>
        </div>
        <div class="msg-body">${formattedContent}</div>
      </div>
      ${isUser ? `<img src="${avatar || ''}" class="msg-avatar" alt="You" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'" />` : ''}
    </div>
  `;
}

function appendStreamBubble(role, timestamp) {
  const container = $('chat-messages');
  if (!container) return null;
  
  const id = 'stream-msg-' + Date.now();
  const div = document.createElement('div');
  div.id = id;
  const name = 'MoonStomper';
  const timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  
  div.className = 'chat-message-row row-bot';
  div.innerHTML = `
    <div class="msg-avatar" style="color:var(--accent);"><i data-lucide="bot"></i></div>
    <div class="chat-message bot-message">
      <div class="msg-header">
        <span class="msg-author">${name}</span>
        <span class="msg-time">${timeStr}</span>
      </div>
      <div class="msg-body"></div>
    </div>
  `;
  container.appendChild(div);
  initIcons();
  return id;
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
  
  let formattedContent = formatChatContent(content);

  if (modelUsed && !isUser) {
    formattedContent += `<div class="model-badge">Generated via ${escHtml(modelUsed)}</div>`;
  }

  div.className = `chat-message-row ${isUser ? 'row-user' : 'row-bot'}`;
  div.innerHTML = `
    ${!isUser ? `<div class="msg-avatar" style="color:var(--accent);"><i data-lucide="bot"></i></div>` : ''}
    <div class="chat-message ${bubbleClass}">
      <div class="msg-header">
        <span class="msg-author">${name}</span>
        <span class="msg-time">${timeStr}</span>
      </div>
      <div class="msg-body">${formattedContent}</div>
    </div>
    ${isUser ? `<img src="${avatar || ''}" class="msg-avatar" alt="You" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'" />` : ''}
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
  div.innerHTML = `
    <div class="msg-avatar" style="color:var(--accent);"><i data-lucide="bot"></i></div>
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

async function renderCampaignInsideTab() {
  const container = $('campaign-tab-container');
  if (!container) return;

  const data = await api('/api/user/story');
  if (!data) {
    container.innerHTML = `<div class="text-danger p-3">Failed to load story scroll.</div>`;
    return;
  }

  if (data.hasCharacter === false) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">⚔️</div>
        <div class="empty-title">No Cultivator Found</div>
        <p class="empty-desc">You have not initiated your path of martial cultivation. Please start your journey first!</p>
      </div>
    `;
    return;
  }

  const node = data.current_node;
  const history = data.history || [];
  const choices = node.choices || [];

  // Clear any existing typing timeout to avoid ghost overlaps
    if (_typingTimeout) {
      clearTimeout(_typingTimeout);
      _typingTimeout = null;
  }

  // Construct Visual Novel layout inside the tab container
  container.innerHTML = `
    <div class="story-container">
      <div class="story-main-panel" style="background: transparent; border: none; padding: 0;">
        <div class="story-grid">
          <!-- LEFT PORTRAIT: Landscape art in a golden double-border frame -->
          <div class="story-image-wrap">
            <img src="${node.image_url || '/generated_art/default_wuxia.png'}" alt="Jianghu Scene" class="story-image" id="story-scene-img" onerror="this.onerror=null; this.src='/generated_art/default_wuxia.png'" />
            <div class="story-depth-badge">Node: ${node.node_id} | Depth: ${node.depth}</div>
          </div>
          
          <!-- RIGHT COLUMN: Elegant scroll typewriter + choices -->
          <div class="story-content-wrap" style="cursor: pointer;" onclick="if(window._skipStoryTyping) window._skipStoryTyping()" title="Click to skip typewriter text reveal">
            <div>
              <div class="story-header-title">📜 Jianghu Chronicles</div>
              <div class="story-text-container story-typewriter-text" id="story-typewriter-text" style="font-family: 'Spectral', serif;">
                <!-- Filled character by character -->
              </div>
            </div>
            
            <div class="story-actions-section" style="margin-top: 1rem;">
              <div style="font-family: 'Cinzel', serif; font-size: 0.85rem; color: var(--accent); font-weight: 700; text-transform: uppercase; margin-bottom: 0.5rem; letter-spacing: 0.5px;">Choose Your Destiny:</div>
              <div class="story-choices-grid" id="story-choices-container">
                ${choices.map((choice, idx) => `
                  <button class="btn btn-primary story-choice-btn" data-action="${choice.label}">
                    ${choice.label}
                  </button>
                `).join('')}
              </div>
              
              <!-- Custom Will Action input -->
              ${node.node_id === 'kaifeng_square' ? '' : `
                <div class="story-custom-action-wrap" id="story-custom-action-wrap">
                  <div style="font-family: 'Cinzel', serif; font-size: 0.8rem; color: var(--text-muted); text-transform: uppercase; margin-bottom: 0.4rem;">Or Scribe Your Custom Will:</div>
                  <div style="display:flex; gap:0.5rem;">
                    <input type="text" id="story-custom-input" class="story-input" placeholder="What is your next action? (e.g. Meditate near the waterfall)..." maxlength="200" />
                    <button class="btn btn-accent" id="story-custom-submit-btn" style="font-family: 'Cinzel', serif; font-weight: 700;">Scribe Will</button>
                  </div>
                </div>
              `}
            </div>
          </div>
        </div>
      </div>
      
      <!-- BOTTOM CHRONICLE TIMELINE -->
      ${history.length === 0 ? '' : `
        <div class="card mt-2" style="background: rgba(9, 14, 12, 0.4); border: 1.5px solid var(--border-light); padding: 1.25rem;">
          <div style="font-family: 'Cinzel', serif; font-size: 1.05rem; color: var(--accent); font-weight: 700; margin-bottom: 0.75rem;">⏳ Timeline Scroll of Visited Paths</div>
          <div class="timeline-container">
            ${history.map((h, idx) => `
              <div class="timeline-item">
                <div class="timeline-dot"></div>
                <div class="timeline-content">
                  <div class="timeline-meta">
                    <span class="timeline-action" style="font-weight: 700; color: var(--accent);">Action: ${h.action_taken}</span>
                    <span class="timeline-depth" style="font-family: var(--font-mono);">Depth ${h.depth}</span>
                  </div>
                  <div class="timeline-body-wrap" style="margin-top: 0.4rem;">
                    <img src="${h.image_url || '/generated_art/default_wuxia.png'}" class="timeline-thumb" onerror="this.onerror=null; this.src='/generated_art/default_wuxia.png'" />
                    <p class="timeline-story-text">${h.story_text}</p>
                  </div>
                </div>
              </div>
            `).reverse().join('')}
          </div>
        </div>
      `}
    </div>
  `;

  // Bind Choice Buttons Click events
  container.querySelectorAll('.story-choice-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      if (document.getElementById('story-choices-container').style.pointerEvents === 'none') return;
      const action = btn.dataset.action;
      await submitCampaignAction(action);
    });
  });

  // Bind Custom Action submit button
  const submitBtn = $('story-custom-submit-btn');
  if (submitBtn) {
    submitBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (document.getElementById('story-custom-action-wrap').style.pointerEvents === 'none') return;
      const input = $('story-custom-input');
      const action = input.value.trim();
      if (!action) {
        toast('Action cannot be empty!', 'warning');
        return;
      }
      await submitCampaignAction(action);
    });

    // Enter key press support
    $('story-custom-input').addEventListener('keypress', async (e) => {
      e.stopPropagation();
      if (document.getElementById('story-custom-action-wrap').style.pointerEvents === 'none') return;
      if (e.key === 'Enter') {
        const action = e.target.value.trim();
        if (!action) {
          toast('Action cannot be empty!', 'warning');
          return;
        }
        await submitCampaignAction(action);
      }
    });
    $('story-custom-input').addEventListener('click', (e) => e.stopPropagation());
  }

  // Typewriter reveal logic
  const cleanedText = node.story_text.replace(/\n/g, '<br/>');
  const textContainer = $('story-typewriter-text');
  const choicesGrid = $('story-choices-container');
  const customWrap = $('story-custom-action-wrap');

  if (choicesGrid) {
    choicesGrid.style.opacity = '0.1';
    choicesGrid.style.pointerEvents = 'none';
  }
  if (customWrap) {
    customWrap.style.opacity = '0.1';
    customWrap.style.pointerEvents = 'none';
  }

  let i = 0;
  let isTag = false;
  let textBuffer = '';

  const typeChar = () => {
    if (i < cleanedText.length) {
      const char = cleanedText[i];
      if (char === '<') isTag = true;
      if (char === '>') {
        isTag = false;
        textBuffer += char;
        if (textContainer) textContainer.innerHTML = textBuffer;
        i++;
        _typingTimeout = setTimeout(typeChar, 5);
        return;
      }
      
      textBuffer += char;
      if (!isTag) {
        if (textContainer) textContainer.innerHTML = textBuffer;
        i++;
        _typingTimeout = setTimeout(typeChar, 10);
      } else {
        i++;
        typeChar();
      }
    } else {
      finishTyping();
    }
  };

  const finishTyping = () => {
    if (_typingTimeout) clearTimeout(_typingTimeout);
    if (textContainer) {
      textContainer.innerHTML = cleanedText;
      textContainer.classList.remove('story-typewriter-text');
    }
    if (choicesGrid) {
      choicesGrid.style.opacity = '1';
      choicesGrid.style.pointerEvents = 'auto';
      choicesGrid.style.transition = 'opacity 0.4s ease';
    }
    if (customWrap) {
      customWrap.style.opacity = '1';
      customWrap.style.pointerEvents = 'auto';
      customWrap.style.transition = 'opacity 0.4s ease';
    }
    _typingTimeout = null;
    window._skipStoryTyping = null;
  };

  window._skipStoryTyping = finishTyping;
  typeChar();
}

async function submitCampaignAction(action) {
  const containers = document.querySelectorAll('.story-choice-btn, #story-custom-submit-btn, #story-custom-input');
  containers.forEach(el => el.disabled = true);
  
  const submitBtn = $('story-custom-submit-btn');
  if (submitBtn) submitBtn.textContent = 'Generating...';

  toast('Scribing your narrative choice into the scrolls...', 'info');

  const res = await api('/api/user/story/action', {
    method: 'POST',
    body: JSON.stringify({ action })
  });

  if (res && res.success) {
    toast('Your story has progressed!', 'success');
    renderUserGame();
  } else {
    containers.forEach(el => el.disabled = false);
    if (submitBtn) submitBtn.textContent = 'Scribe Will';
  }
}

export { renderUserChat, renderCampaignInsideTab };
