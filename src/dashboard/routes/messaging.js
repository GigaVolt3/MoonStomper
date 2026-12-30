import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { LRUCache } from 'lru-cache';
import { appGet, appRun } from '../../database/appChatDb.js';
import { getGithubDbConfig } from '../../database/githubDbSync.js';
import { ALLOWED_MEDIA_EXTS, allowedExtension, randomFilename, sniffContentType } from '../../utils/uploadUtils.js';
import { getMessagingHub } from '../../services/messagingHub.js';
import {
  MessagingError,
  addGroupMember,
  blockUser,
  blockedUserIdsFor,
  canUseUpload,
  conversationMemberIds,
  createDirectConversation,
  createGroupConversation,
  deleteMessage,
  editMessage,
  forwardMessage,
  getConversationDetails,
  getInvitePreview,
  getMessageForUser,
  getUnreadTotal,
  isBlockedBetween,
  joinByInviteCode,
  leaveGroup,
  listBlocks,
  listConversationMedia,
  listConversations,
  listMessages,
  listPinnedMessages,
  markConversationRead,
  pinMessage,
  reactionsForMessage,
  removeGroupMember,
  rotateInviteCode,
  searchMessages,
  searchUsers,
  sendMessage,
  setGroupMemberRole,
  toggleReaction,
  unblockUser,
  unpinMessage,
  updateGroup
} from '../../services/messaging.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UPLOAD_DIR = path.resolve(__dirname, '../../../data/chat-uploads');
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// Browsers and the app cannot show these, so they are refused before the upload.
const NOT_FOR_CHAT = ['.heic', '.heif', '.ico'];
const CHAT_ALLOWED_EXTS = new Set([
  ...[...ALLOWED_MEDIA_EXTS].filter((ext) => !NOT_FOR_CHAT.includes(ext)),
  '.ogg', '.oga', '.m4a', '.aac', '.mov'
]);

const EXT_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain'
};

const INLINE_MIMES = /^(image\/(png|jpeg|gif|webp|avif|bmp|tiff)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp3|wav|x-wav|webm|ogg|mp4|x-m4a|aac)|application\/pdf)$/;

function isAllowedChatMime(mime) {
  const value = String(mime || '').toLowerCase();
  if (INLINE_MIMES.test(value)) return true;
  return ['application/zip', 'application/vnd.rar', 'application/msword', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain'].includes(value);
}

function uploadDir() {
  const dir = process.env.MOONSTOMPER_CHAT_UPLOAD_DIR || DEFAULT_UPLOAD_DIR;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.resolve(dir);
}

// Chat attachment files live in GitHub (database repo, chat-uploads/) so
// they survive ephemeral-filesystem restarts; the local disk copy is a
// cache. Uses the same GITHUB_DB_* credentials as the structured DB sync.
const CHAT_GITHUB_PREFIX = 'chat-uploads';

async function githubUploadChatFile(storedName, buffer) {
  const config = getGithubDbConfig();
  if (!config.configured) return false;
  const filePath = `${CHAT_GITHUB_PREFIX}/${storedName}`;
  const baseHeaders = {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'MoonStomper-ChatUploads/1.0'
  };
  let sha = null;
  const getRes = await fetch(`https://api.github.com/repos/${config.repo}/contents/${filePath}?ref=${config.branch}`, {
    headers: baseHeaders,
    signal: AbortSignal.timeout(30000)
  }).catch(() => null);
  if (getRes?.ok) {
    sha = (await getRes.json().catch(() => null))?.sha || null;
  }
  const res = await fetch(`https://api.github.com/repos/${config.repo}/contents/${filePath}`, {
    method: 'PUT',
    headers: { ...baseHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `chat upload ${storedName}`,
      content: Buffer.from(buffer).toString('base64'),
      branch: config.branch,
      ...(sha ? { sha } : {})
    }),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub chat upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  return true;
}

async function githubDownloadChatFile(storedName) {
  const config = getGithubDbConfig();
  if (!config.configured) return null;
  const filePath = `${CHAT_GITHUB_PREFIX}/${storedName}`;
  const res = await fetch(`https://api.github.com/repos/${config.repo}/contents/${filePath}?ref=${config.branch}`, {
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/vnd.github.raw',
      'User-Agent': 'MoonStomper-ChatUploads/1.0'
    },
    signal: AbortSignal.timeout(60000)
  }).catch(() => null);
  if (!res?.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

function defaultChatFileStore() {
  return { upload: githubUploadChatFile, download: githubDownloadChatFile };
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(error => sendMessagingError(res, error));
}

function sendMessagingError(res, error) {
  if (error instanceof MessagingError) {
    return res.status(error.status).json({ error: error.message, code: error.code });
  }
  console.error('[Messages] route failed:', error);
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

function hub() {
  return getMessagingHub();
}

function emitConversation(conversationId, event) {
  Promise.resolve(hub()?.emitToConversation(conversationId, event))
    .catch(err => console.warn('[Messages] live update failed:', err.message));
}

// "mine" depends on who looks at the message, so every member gets their own copy.
function emitNewMessage(message) {
  emitConversation(message.conversationId, (userId) => ({
    type: 'message.created',
    conversationId: String(message.conversationId),
    message: { ...message, mine: String(message.sender?.id) === userId }
  }));
}

// Title, invite code and unread count of a chat also differ per member.
function emitConversationState(conversationId, type) {
  emitConversation(conversationId, async (userId) => ({
    type,
    conversation: (await getConversationDetails(conversationId, userId)).conversation
  }));
}

function emitUser(userId, event) {
  hub()?.emitToUser(userId, event);
}

export function registerMessagingRoutes(app, deps = {}) {
  const { requireAppAccount, engine } = deps;
  const chatFileStore = deps.chatFileStore === null
    ? { upload: async () => false, download: async () => null }
    : (deps.chatFileStore || defaultChatFileStore());

  // App-internal notifications (DMs, private-chat calls). These never touch
  // Discord presence: rows carry no guild/channel, category dm/vc_call, so
  // the engine's Discord-active and backlog gates exempt them by design.
  // Fire-and-forget: a notification failure must never break message send.
  function directPreview(message) {
    const text = String(message?.content || '').trim();
    if (text) return text.length > 200 ? text.slice(0, 200) + '…' : text;
    switch (message?.kind) {
      case 'image': return '[Photo]';
      case 'audio': return '[Voice message]';
      case 'video': return '[Video]';
      case 'mixed': return '[Attachment]';
      default: return '[Attachment]';
    }
  }

  async function notifyDirectMessage(message) {
    if (!engine || typeof engine.dispatchNotification !== 'function') return;
    if (!message?.conversationId || !message?.sender?.id) return;
    try {
      const conversationId = String(message.conversationId);
      const senderId = String(message.sender.id);
      const senderName = message.sender.displayName || message.sender.username || 'Member';
      const memberIds = await conversationMemberIds(conversationId);
      const blockedIds = await blockedUserIdsFor(senderId).catch(() => new Set());
      const recipients = [...new Set(memberIds.map(String))]
        .filter((id) => id && id !== senderId && !blockedIds.has(id));
      if (!recipients.length) return;

      let conversationType = 'dm';
      let title = senderName;
      try {
        const details = await getConversationDetails(conversationId, senderId);
        conversationType = details.conversation.type || 'dm';
        if (conversationType === 'group') {
          title = details.conversation.title || senderName;
        }
      } catch {}

      const preview = directPreview(message);
      const body = conversationType === 'group' ? `${senderName}: ${preview}` : preview;
      const results = await Promise.allSettled(recipients.map((userId) => engine.dispatchNotification({
        userId,
        id: `dm_${conversationId}_${message.id}_${userId}`,
        category: 'dm',
        subType: 'dm',
        title,
        message: body,
        priority: 'high',
        data: {
          conversationId,
          conversation: { id: conversationId, type: conversationType, title },
          sender: {
            id: senderId,
            username: message.sender.username || senderName,
            displayName: senderName,
            avatar: message.sender.avatar || null
          },
          messageId: String(message.id),
          deepLink: { view: 'messages', conversationId, messageId: String(message.id) }
        }
      })));
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed) console.warn(`[Messages] direct notification failed for ${failed}/${recipients.length} recipients`);
    } catch (err) {
      console.warn('[Messages] direct notification failed:', err.message);
    }
  }

  const callNotifyAt = new LRUCache({ max: 2000, ttl: 30000 });
  async function notifyPrivateCall(conversation, caller, callerName) {
    if (!engine || typeof engine.dispatchNotification !== 'function') return 0;
    const conversationId = String(conversation.id);
    const callerId = String(caller);
    const throttleKey = `${callerId}:${conversationId}`;
    const now = Date.now();
    if (now - (callNotifyAt.get(throttleKey) || 0) < 30000) return 0;
    callNotifyAt.set(throttleKey, now);

    const memberIds = await conversationMemberIds(conversationId);
    const blockedIds = await blockedUserIdsFor(callerId).catch(() => new Set());
    const recipients = [...new Set(memberIds.map(String))]
      .filter((id) => id && id !== callerId && !blockedIds.has(id));
    if (!recipients.length) return 0;

    const isGroup = conversation.type === 'group';
    const title = isGroup ? (conversation.title || 'Group chat') : callerName;
    const body = isGroup
      ? `${callerName} started a voice call`
      : `${callerName} is calling you`;
    const results = await Promise.allSettled(recipients.map((userId) => engine.dispatchNotification({
      userId,
      category: 'vc_call',
      subType: 'vc_call',
      title,
      message: body,
      priority: 'urgent',
      data: {
        conversationId,
        conversation: { id: conversationId, type: conversation.type || 'dm', title },
        sender: { id: callerId, username: callerName, displayName: callerName },
        deepLink: { view: 'messages', conversationId }
      }
    })));
    const sent = results.filter((r) => r.status === 'fulfilled').length;
    return sent;
  }

  const storage = multer.diskStorage({
    destination(req, file, cb) {
      try { cb(null, uploadDir()); } catch (e) { cb(e); }
    },
    filename(req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = CHAT_ALLOWED_EXTS.has(ext) ? ext : '.bin';
      cb(null, randomFilename(safeExt));
    }
  });

  const upload = multer({
    storage,
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    fileFilter(req, file, cb) {
      if (!allowedExtension(file.originalname, CHAT_ALLOWED_EXTS)) {
        return cb(new MessagingError('That file type is not allowed.', { code: 'FILE_TYPE', status: 400 }));
      }
      cb(null, true);
    }
  }).single('file');

  // Waiting uploads are on disk, not in memory; people send several pictures at once.
  const MAX_UPLOAD_QUEUE = deps.maxUploadQueue ?? 20;
  let activeUploads = 0;
  const uploadWaiters = [];

  function acquireUploadSlot(req, res) {
    if (res.destroyed || res.writableEnded) return Promise.resolve(null);
    if (activeUploads === 0 && uploadWaiters.length === 0) {
      activeUploads += 1;
      return Promise.resolve(true);
    }
    if (uploadWaiters.length >= MAX_UPLOAD_QUEUE) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiter = { req, res, settled: false, onClose: null, finish: null };
      waiter.finish = (value) => {
        if (waiter.settled) return;
        waiter.settled = true;
        if (waiter.onClose) {
          try { res.removeListener('close', waiter.onClose); } catch {}
        }
        resolve(value);
      };
      waiter.onClose = () => {
        const index = uploadWaiters.indexOf(waiter);
        if (index >= 0) uploadWaiters.splice(index, 1);
        waiter.finish(null);
      };
      res.once('close', waiter.onClose);
      uploadWaiters.push(waiter);
      if (res.destroyed || res.writableEnded) waiter.onClose();
    });
  }

  function releaseUploadSlot() {
    activeUploads = Math.max(0, activeUploads - 1);
    while (uploadWaiters.length) {
      const next = uploadWaiters.shift();
      if (!next) break;
      if (next.settled || next.res.destroyed || next.res.writableEnded) {
        next.finish(null);
        continue;
      }
      activeUploads += 1;
      next.finish(true);
      return;
    }
  }

  async function finishUpload(req, res, err) {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code !== 'LIMIT_FILE_SIZE') console.warn('[Messages] Upload failed:', err.message);
        const message = err.code === 'LIMIT_FILE_SIZE'
          ? 'Files must be 25 MB or smaller.'
          : 'Upload failed. Check the file and try again.';
        return res.status(400).json({ error: message, code: err.code });
      }
      return sendMessagingError(res, err);
    }
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const filePath = req.file.path;
    try {
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const head = Buffer.alloc(64);
      let read = 0;
      const handle = await fs.promises.open(filePath, 'r');
      try {
        const result = await handle.read(head, 0, 64, 0);
        read = result.bytesRead;
      } finally {
        await handle.close();
      }
      const sniffed = sniffContentType(head.subarray(0, read), ext);
      const hint = String(req.body?.kind || '').toLowerCase();
      let mime = isAllowedChatMime(sniffed) ? sniffed : null;
      // A picture is only a picture when its content says so. A phone photo
      // renamed to .jpg would be stored and then never show.
      const claimsImage = (EXT_MIME[ext] || req.file.mimetype || '').startsWith('image/');
      if (!mime && !claimsImage && EXT_MIME[ext]) mime = EXT_MIME[ext];
      if (!mime && !claimsImage && isAllowedChatMime(req.file.mimetype)) mime = req.file.mimetype;
      if (hint === 'audio' && ext === '.webm') mime = 'audio/webm';
      if (!mime || !isAllowedChatMime(mime)) {
        try { await fs.promises.unlink(filePath); } catch {}
        return res.status(400).json({ error: 'That file type is not allowed.', code: 'FILE_TYPE' });
      }

      const id = crypto.randomUUID();
      const width = Number(req.body?.width) || null;
      const height = Number(req.body?.height) || null;
      const durationMs = Number(req.body?.durationMs) || null;
      const now = Date.now();
      await appRun(
        `INSERT INTO chat_uploads (id, stored_name, filename, mime_type, size_bytes, width, height, duration_ms, uploader_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, path.basename(filePath), String(req.file.originalname || 'file').slice(0, 180),
          mime, req.file.size, width, height, durationMs, String(req.appUser.discord_user_id), now]
      );

      try {
        let payload = await fs.promises.readFile(filePath);
        try {
          await chatFileStore.upload(path.basename(filePath), payload);
        } finally {
          payload = null;
        }
      } catch (e) {
        console.warn('[Messages] GitHub chat upload failed, file kept local only:', e.message);
      }

      return res.json({
        attachment: {
          id,
          filename: String(req.file.originalname || 'file').slice(0, 180),
          mimeType: mime,
          sizeBytes: req.file.size,
          width,
          height,
          durationMs,
          url: `/api/messages/attachments/${id}/file`
        }
      });
    } catch (e) {
      try { await fs.promises.unlink(filePath); } catch {}
      return sendMessagingError(res, e);
    }
  }

  async function handleMulterDone(req, res, err) {
    if (err) {
      if (req.file?.path) {
        try { await fs.promises.unlink(req.file.path); } catch {}
      }
      return finishUpload(req, res, err);
    }
    if (!req.file) return finishUpload(req, res, null);

    const acquired = await acquireUploadSlot(req, res);
    if (acquired !== true) {
      try { await fs.promises.unlink(req.file.path); } catch {}
      if (acquired === false && !res.destroyed && !res.writableEnded) {
        res.setHeader('Retry-After', '5');
        return res.status(503).json({ error: 'Uploads are busy. Try again shortly.', code: 'UPLOAD_BUSY' });
      }
      return undefined;
    }
    if (res.destroyed || res.writableEnded) {
      try { await fs.promises.unlink(req.file.path); } catch {}
      releaseUploadSlot();
      return undefined;
    }
    try {
      await finishUpload(req, res, null);
    } catch (e) {
      if (!res.headersSent && !res.destroyed) {
        try { sendMessagingError(res, e); } catch {}
      }
    } finally {
      releaseUploadSlot();
    }
    return undefined;
  }

  app.post('/api/messages/uploads', requireAppAccount, (req, res) => {
    upload(req, res, (err) => {
      handleMulterDone(req, res, err).catch(() => {
        if (!res.headersSent && !res.destroyed) {
          try { sendMessagingError(res, new Error('Upload failed.')); } catch {}
        }
      });
    });
  });

  app.get('/api/messages/attachments/:id/file', requireAppAccount, async (req, res) => {
    try {
      const id = String(req.params.id || '');
      const record = await appGet('SELECT * FROM chat_uploads WHERE id = ?', [id]);
      if (!record) return res.status(404).json({ error: 'File not found.' });

      const userId = String(req.appUser.discord_user_id);
      if (!(await canUseUpload(record, userId))) {
        return res.status(403).json({ error: 'You do not have access to this file.' });
      }

      const storedName = path.basename(String(record.stored_name));
      const filePath = path.join(uploadDir(), storedName);
      if (!fs.existsSync(filePath)) {
        const remote = await chatFileStore.download(storedName).catch(() => null);
        if (!remote) return res.status(404).json({ error: 'File not found.' });
        fs.writeFileSync(filePath, remote);
      }

      const inline = INLINE_MIMES.test(record.mime_type);
      res.setHeader('Content-Type', record.mime_type === 'text/plain' ? 'text/plain; charset=utf-8' : record.mime_type);
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${String(record.filename).replace(/["\\\r\n]/g, '')}"`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(storedName, { root: uploadDir() });
    } catch (e) {
      return sendMessagingError(res, e);
    }
  });

  app.get('/api/messages/conversations', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const conversations = await listConversations(userId);
    const totalUnread = await getUnreadTotal(userId);
    res.json({ conversations, totalUnread });
  }));

  app.post('/api/messages/conversations/dm', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await createDirectConversation(userId, req.body?.userId);
    emitConversationState(details.conversation.id, 'conversation.created');
    res.json(details);
  }));

  app.post('/api/messages/conversations/group', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await createGroupConversation(userId, {
      name: req.body?.name,
      memberIds: req.body?.memberIds,
      avatar: req.body?.avatar,
      allowEmpty: Boolean(req.body?.allowEmpty)
    });
    emitConversationState(details.conversation.id, 'conversation.created');
    res.json(details);
  }));

  app.get('/api/messages/conversations/:id', requireAppAccount, asyncHandler(async (req, res) => {
    const details = await getConversationDetails(req.params.id, req.appUser.discord_user_id);
    res.json(details);
  }));

  app.patch('/api/messages/conversations/:id', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await updateGroup(req.params.id, userId, {
      name: req.body?.name,
      avatar: req.body?.avatar
    });
    emitConversationState(req.params.id, 'conversation.updated');
    res.json(details);
  }));

  app.post('/api/messages/conversations/:id/members', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await addGroupMember(req.params.id, userId, req.body?.userId);
    emitConversationState(req.params.id, 'conversation.updated');
    res.json(details);
  }));

  app.delete('/api/messages/conversations/:id/members/:userId', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const removedId = String(req.params.userId);
    const details = await removeGroupMember(req.params.id, userId, removedId);
    emitUser(removedId, { type: 'conversation.removed', conversationId: String(req.params.id) });
    emitConversationState(req.params.id, 'conversation.updated');
    res.json(details);
  }));

  app.patch('/api/messages/conversations/:id/members/:userId', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await setGroupMemberRole(req.params.id, userId, req.params.userId, req.body?.role);
    emitConversationState(req.params.id, 'conversation.updated');
    res.json(details);
  }));

  app.post('/api/messages/conversations/:id/leave', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const before = await conversationMemberIds(req.params.id);
    const result = await leaveGroup(req.params.id, userId);
    emitUser(userId, { type: 'conversation.removed', conversationId: String(req.params.id) });
    const event = { type: 'conversation.updated', conversationId: String(req.params.id), leftUserId: userId };
    for (const memberId of before) {
      if (memberId !== userId) emitUser(memberId, event);
    }
    res.json(result);
  }));

  app.post('/api/messages/conversations/:id/invite', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await rotateInviteCode(req.params.id, req.appUser.discord_user_id);
    emitConversationState(req.params.id, 'conversation.updated');
    res.json(result);
  }));

  app.get('/api/messages/invites/:code', requireAppAccount, asyncHandler(async (req, res) => {
    const preview = await getInvitePreview(req.params.code);
    res.json({ invite: preview });
  }));

  app.post('/api/messages/invites/:code/join', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const details = await joinByInviteCode(userId, req.params.code);
    emitConversationState(details.conversation.id, 'conversation.created');
    emitConversation(details.conversation.id, { type: 'conversation.members', conversationId: details.conversation.id });
    res.json(details);
  }));

  app.get('/api/messages/conversations/:id/messages', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await listMessages(req.params.id, req.appUser.discord_user_id, {
      before: req.query.before,
      limit: req.query.limit
    });
    res.json(result);
  }));

  app.post('/api/messages/conversations/:id/messages', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const message = await sendMessage(req.params.id, userId, {
      content: req.body?.content,
      replyToId: req.body?.replyToId,
      attachments: req.body?.attachments,
      clientId: req.body?.clientId
    });
    const { repeated, ...saved } = message;
    if (!repeated) {
      emitNewMessage(saved);
      notifyDirectMessage(saved).catch(() => {});
    }
    res.status(repeated ? 200 : 201).json({ message: saved });
  }));

  app.get('/api/messages/conversations/:id/messages/search', requireAppAccount, asyncHandler(async (req, res) => {
    const messages = await searchMessages(req.params.id, req.appUser.discord_user_id, req.query.q);
    res.json({ messages });
  }));

  app.get('/api/messages/conversations/:id/pins', requireAppAccount, asyncHandler(async (req, res) => {
    const messages = await listPinnedMessages(req.params.id, req.appUser.discord_user_id);
    res.json({ messages });
  }));

  app.get('/api/messages/conversations/:id/media', requireAppAccount, asyncHandler(async (req, res) => {
    const media = await listConversationMedia(req.params.id, req.appUser.discord_user_id);
    res.json({ media });
  }));

  app.post('/api/messages/conversations/:id/read', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = req.appUser.discord_user_id;
    const result = await markConversationRead(req.params.id, userId, req.body?.messageId);
    emitConversation(req.params.id, { type: 'read.updated', ...result, readerId: String(userId) });
    try { await engine?.markDirectRead?.(userId, String(req.params.id)); } catch {}
    res.json(result);
  }));

  // Private-chat voice call ring: client calls this after joining the call.
  // Urgent vc_call rows bypass Discord-active/backlog suppression entirely.
  app.post('/api/messages/conversations/:id/call', requireAppAccount, asyncHandler(async (req, res) => {
    const userId = String(req.appUser.discord_user_id);
    const details = await getConversationDetails(req.params.id, userId);
    if (details.conversation.type === 'dm') {
      const other = details.members.find((m) => String(m.id) !== userId);
      if (other && await isBlockedBetween(userId, other.id)) {
        throw new MessagingError("You can't message this person.", { code: 'BLOCKED', status: 403 });
      }
    }
    const caller = details.members.find((m) => String(m.id) === userId);
    const callerName = caller?.displayName || caller?.username || 'Member';
    let notified = 0;
    try {
      notified = await notifyPrivateCall(details.conversation, userId, callerName);
    } catch (err) {
      console.warn('[Messages] private call notification failed:', err.message);
    }
    res.json({ ok: true, notified });
  }));

  app.patch('/api/messages/messages/:id', requireAppAccount, asyncHandler(async (req, res) => {
    const message = await editMessage(req.params.id, req.appUser.discord_user_id, req.body?.content);
    emitConversation(message.conversationId, async (userId) => ({
      type: 'message.updated',
      message: await getMessageForUser(message.id, userId)
    }));
    res.json({ message });
  }));

  app.delete('/api/messages/messages/:id', requireAppAccount, asyncHandler(async (req, res) => {
    const scope = req.query.scope === 'me' ? 'me' : 'everyone';
    const result = await deleteMessage(req.params.id, req.appUser.discord_user_id, scope);
    if (scope === 'everyone') {
      emitConversation(result.conversationId, { type: 'message.deleted', ...result });
    }
    res.json(result);
  }));

  app.post('/api/messages/messages/:id/forward', requireAppAccount, asyncHandler(async (req, res) => {
    const messages = await forwardMessage(req.params.id, req.appUser.discord_user_id, req.body?.conversationIds);
    for (const message of messages) {
      emitNewMessage(message);
      notifyDirectMessage(message).catch(() => {});
    }
    res.json({ messages });
  }));

  app.post('/api/messages/messages/:id/reactions', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await toggleReaction(req.params.id, req.appUser.discord_user_id, req.body?.emoji);
    emitConversation(result.conversationId, async (userId) => ({
      type: 'message.reactions',
      ...result,
      reactions: await reactionsForMessage(result.messageId, userId)
    }));
    res.json(result);
  }));

  app.post('/api/messages/messages/:id/pin', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await pinMessage(req.params.id, req.appUser.discord_user_id);
    emitConversation(result.conversationId, { type: 'message.pinned', ...result });
    res.json(result);
  }));

  app.delete('/api/messages/messages/:id/pin', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await unpinMessage(req.params.id, req.appUser.discord_user_id);
    emitConversation(result.conversationId, { type: 'message.unpinned', ...result });
    res.json(result);
  }));

  app.get('/api/messages/blocks', requireAppAccount, asyncHandler(async (req, res) => {
    const blocks = await listBlocks(req.appUser.discord_user_id);
    res.json({ blocks });
  }));

  app.post('/api/messages/blocks/:userId', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await blockUser(req.appUser.discord_user_id, req.params.userId);
    res.json(result);
  }));

  app.delete('/api/messages/blocks/:userId', requireAppAccount, asyncHandler(async (req, res) => {
    const result = await unblockUser(req.appUser.discord_user_id, req.params.userId);
    res.json(result);
  }));

  app.get('/api/messages/users/search', requireAppAccount, asyncHandler(async (req, res) => {
    const users = await searchUsers(req.appUser.discord_user_id, req.query.q);
    res.json({ users });
  }));
}