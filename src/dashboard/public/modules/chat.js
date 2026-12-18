import { State, $, toast, escHtml } from '../core.js';
import { navigate } from '../app.js';
import { renderChatServers, stopChatServersStream } from './chatServers.js';
import { renderUserChat } from './userChat.js';

// C1/C3/C4: Chat shell with Servers | Messages | Assistant segments.
// - Servers: guild mirror from chatServers.js (C2, /api/beta/* unchanged).
// - Messages: the existing standalone DMs/groups page (/messages,
//   messages.js + messaging APIs) embedded unchanged so every feature
//   (filters, search, unread, new DM/group, composer limits, emoji,
//   voice notes, typing/presence/seen-by, load-older, pins, invites)
//   keeps working exactly as before. /messages still serves directly
//   for deep links and bookmarks. When framed it marks itself embedded
//   and hides the duplicate footer controls; sign-out lives only in the shell.
// - Assistant: the existing assistant (userChat.js, also reachable as the
//   standalone /user-chat page) renders inline inside the shell. The
//   retired floating Wiki Guide Finder entry lives here as the wiki-guide
//   mode in the assistant's mode select and ?q= deep link.

export function chatSegmentFromSearch(search) {
  const params = new URLSearchParams(String(search || ''));
  const tab = (params.get('tab') || '').toLowerCase();
  if (tab === 'servers' || tab === 'messages' || tab === 'assistant') return tab;
  if (params.get('dm') === '1' || params.get('conversationId')) return 'messages';
  return 'servers';
}

export function messagesFrameSrc(search) {
  const params = new URLSearchParams(String(search || ''));
  const out = new URLSearchParams();
  const conversationId = params.get('conversationId');
  if (conversationId) out.set('conversationId', conversationId);
  const dm = params.get('dm');
  if (dm) out.set('dm', dm);
  const qs = out.toString();
  return qs ? `/messages?${qs}` : '/messages';
}

function switchChatTab(next, current) {
  if (!next || next === current) return;
  navigate(`chat?tab=${next}`);
}

export async function renderChat() {
  stopChatServersStream();
  const search = typeof window !== 'undefined' ? window.location.search : '';
  const params = new URLSearchParams(String(search || ''));
  const segment = chatSegmentFromSearch(search);
  const features = State.user?.features || { ai: true };
  const canAssistant = features.ai !== false;

  if (segment === 'assistant' && !canAssistant) {
    toast('Assistant is not available for your account', 'warning');
    switchChatTab('servers', segment);
    return;
  }

  const pc = $('page-content');
  if (!pc) return;

  pc.innerHTML = `
    <div class="chat-shell">
      <div class="page-head">
        <h1>Chat</h1>
        <p class="muted">Servers, messages and the assistant in one place.</p>
      </div>
      <div id="chat-shell-body"></div>
    </div>`;

  const body = $('chat-shell-body');
  if (!body) return;
  if (segment === 'messages') {
    body.innerHTML = `<iframe class="chat-messages-frame" title="Messages" src="${escHtml(messagesFrameSrc(search))}" loading="lazy"></iframe>
      <p class="help">Direct messages and group chats. Open a conversation to read, reply and react.</p>`;
    return;
  }
  if (segment === 'assistant') {
    await renderUserChat(body, { initialQuery: params.get('q') || '' });
    return;
  }
  await renderChatServers(body);
}
