import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import { LRUCache } from 'lru-cache';
import { isBotActive, handleSyncCommand } from '../utils/syncManager.js';
import { waitForDb } from '../utils/dbLock.js';
import { 
  saveProfile, 
  hasProfile, 
  getProfile, 
  getGuildApproval, 
  getLastKeyPromptTime, 
  markKeyPromptSent, 
  getLastGuildKeyPromptTime, 
  markGuildKeyPromptSent 
} from '../database/db.js';
import { 
  removePendingConversation, 
  addPendingConversation, 
  getAllPendingConversations,
  getContributorKeys,
  addHistoryMessage,
  getRecentHistory,
  applyMemoryUpdates,
  incrementPersonalityMessageCount
} from '../database/memoryDb.js';
import { syncMemberProfileInAllGuilds } from '../utils/activeMemberSync.js';
import { isBotMentioned } from '../utils/discordUtils.js';
import { getOrAnalyzeImage, getAPIKeysPool, runChatWorker, generateImageBuffer, judgeMessageTrigger, transcribeAudio } from '../utils/groqChat.js';
import { eventBus, Events } from '../services/eventBus.js';

// OWNER ID constant
const OWNER_ID = process.env.BOT_OWNER_ID || '533451328014385182';

// Cache structures using LRUCache to prevent memory leaks
const lastBotReplies = new LRUCache({ max: 1000, ttl: 5 * 60 * 1000 }); // 5 minutes TTL
const activeChatters = new LRUCache({ max: 500, ttl: 10 * 60 * 1000 }); // 10 minutes TTL

// Simple memory maps for channel-level states (since they are key-value and cleared regularly)
const activeFollowUpTrack = new LRUCache({ max: 200, ttl: 5 * 60 * 1000 }); // 5 minutes TTL
const channelSilenceEnd = new LRUCache({ max: 200, ttl: 15 * 60 * 1000 }); // 15 minutes max silence tracking
const channelRollingBuffer = new LRUCache({ max: 200, ttl: 30 * 60 * 1000 }); // 30 minutes TTL for rolling message buffers
const processedMessages = new LRUCache({ max: 1000, ttl: 10 * 60 * 1000 }); // 10 minutes TTL to prevent double replies

// Message queues to avoid race conditions
const channelQueues = new Map();
const CHANNEL_QUEUE_TTL = 15 * 60 * 1000; // 15 minutes
const channelQueueLastAccess = new Map();

// Periodic cleanup of stale channel queue entries (runs every 5 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [channelId, lastAccess] of channelQueueLastAccess) {
    if (now - lastAccess > CHANNEL_QUEUE_TTL) {
      channelQueues.delete(channelId);
      channelQueueLastAccess.delete(channelId);
    }
  }
}, 5 * 60 * 1000).unref();

function enqueueChannelMessage(channelId, task) {
  // Clean up stale channel queues to prevent memory leak
  const now = Date.now();
  if (channelQueueLastAccess.has(channelId)) {
    const lastAccess = channelQueueLastAccess.get(channelId);
    if (now - lastAccess > CHANNEL_QUEUE_TTL) {
      channelQueues.delete(channelId);
      channelQueueLastAccess.delete(channelId);
    }
  }
  channelQueueLastAccess.set(channelId, now);

  if (!channelQueues.has(channelId)) {
    channelQueues.set(channelId, Promise.resolve());
  }
  const currentPromise = channelQueues.get(channelId);
  const nextPromise = currentPromise.then(async () => {
    try {
      await task();
    } catch (err) {
      console.error(`Error in queue task for channel ${channelId}:`, err);
    } finally {
      // Clean up queue entry after task completes if no more pending
      if (channelQueues.get(channelId) === nextPromise) {
        channelQueues.delete(channelId);
        channelQueueLastAccess.delete(channelId);
      }
    }
  });
  channelQueues.set(channelId, nextPromise);
  return nextPromise;
}

// Helper to process all image attachments in a message
async function processMessageAttachments(msg) {
  try {
    const imageAttachments = msg.attachments ? Array.from(msg.attachments.values()).filter(att => att.contentType?.startsWith('image/')) : [];
    if (imageAttachments.length === 0) return "";
    
    const descriptions = [];
    for (const att of imageAttachments) {
      const desc = await getOrAnalyzeImage(att);
      if (desc) {
        descriptions.push(`[Attached Image: ${desc}]`);
      } else {
        descriptions.push(`[Attached Image (Analysis failed)]`);
      }
    }
    return descriptions.join('\n');
  } catch (err) {
    console.error(`❌ [processMessageAttachments Error] Failed to process attachments for message ${msg.id}:`, err.message);
    return "";
  }
}

// Helper to extract full text content from a message (including attachments and embeds)
async function extractMessageText(m, client) {
  if (!m) return "";
  let content = m.content || "";
  
  // Clean bot mention if needed
  if (m.mentions && m.mentions.users && m.mentions.users.has(client.user.id)) {
    content = content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  }

  // Handle attachments (images)
  const hasImg = m.attachments && Array.from(m.attachments.values()).some(att => att.contentType?.startsWith('image/'));
  if (hasImg) {
    const imgNote = await processMessageAttachments(m);
    if (imgNote) {
      content = content ? `${content}\n${imgNote}` : imgNote;
    } else {
      content = content ? `${content} [Attached Image]` : `[Attached Image]`;
    }
  }

  // Handle embeds
  if (m.embeds && m.embeds.length > 0) {
    const embedsText = m.embeds.map(embed => {
      let parts = [];
      if (embed.author && embed.author.name) {
        parts.push(`[Author: ${embed.author.name}]`);
      }
      if (embed.title) {
        parts.push(`**${embed.title}**`);
      }
      if (embed.description) {
        parts.push(embed.description);
      }
      if (embed.fields && Array.isArray(embed.fields) && embed.fields.length > 0) {
        const fieldsStr = embed.fields.map(f => `**${f.name}**: ${f.value}`).join('\n');
        parts.push(fieldsStr);
      }
      if (embed.footer && embed.footer.text) {
        parts.push(`*${embed.footer.text}*`);
      }
      return parts.filter(Boolean).join('\n');
    }).filter(Boolean).join('\n\n');

    if (embedsText) {
      content = content ? `${content}\n${embedsText}` : embedsText;
    }
  }

  return content;
}

/**
 * Main message handler event logic.
 * @param {import('discord.js').Client} client 
 * @param {import('discord.js').Message} message 
 */
export async function handleMessageCreate(client, message) {
  // Wait if database is currently locked/syncing (only for active bot commands)
  if (isBotActive()) {
    await waitForDb();
  }

  // Check if bot is standby/backup
  if (!isBotActive()) {
    // Forward to sync manager (handles SYNC_REQUEST, SYNC_ACK and owner !db- commands)
    const wasSyncCmd = await handleSyncCommand(message).catch(err => {
      console.error('[SyncManager] Error handling command:', err.message);
      return false;
    });
    if (wasSyncCmd) return;
    return; // Block execution of normal bot chatbot/commands in standby mode
  }

  // Also check if owner wants to run !db- commands while active
  const wasSyncCmd = await handleSyncCommand(message).catch(() => false);
  if (wasSyncCmd) return;

  // Ignore bot messages to prevent infinite loops
  if (message.author.bot) return;

  // Deduplicate: If Discord API sends duplicate messageCreate events
  if (processedMessages.has(message.id)) {
    console.log(`⚠️ [Message Deduplication] Caught and ignored duplicate messageCreate event for message ID: ${message.id}`);
    return;
  }
  processedMessages.set(message.id, true);

  // Capture user message in rolling channel buffer
  const channelId = message.channel.id;
  if (!channelRollingBuffer.has(channelId)) {
    channelRollingBuffer.set(channelId, []);
  }
  const buffer = channelRollingBuffer.get(channelId);
  buffer.push({ author: message.author.username, content: message.content });
  if (buffer.length > 5) {
    buffer.shift();
  }

  // Restrict private DMs to bot owner
  const isDm = !message.guild;
  if (isDm && message.author.id !== OWNER_ID) {
    await message.reply("❌ **Private AI chat is restricted.** Please be in a bot's registered server and chat there, or ask the bot owner for permission.").catch(() => null);
    return;
  }

  // ── Auto-clear Vacation/Leave Status on message activity ─────────────────
  const userId = message.author.id;
  if (hasProfile(userId)) {
    const profile = getProfile(userId);
    if (profile.vacation?.on_vacation || profile.leave_status?.on_leave) {
      console.log(`👋 [Vacation Auto-Clear] User ${message.author.tag} active in chat. Clearing vacation status.`);
      
      const updatedVacation = {
        on_vacation: false,
        start_date: '',
        end_date: '',
        duration_raw: '',
        reason: '',
        is_private: false,
        dm_stage: 0,
        next_dm_time: '',
        last_prompt_message_id: '',
        channel_message_id: '',
        channel_message_ids: {}
      };
      const updatedLeave = {
        on_leave: false,
        return_date: '',
        reason: ''
      };
      
      saveProfile(userId, {
        vacation: updatedVacation,
        leave_status: updatedLeave
      }, profile.username || message.author.username);

      // Trigger profile sync in all guilds to restore their nameplate card
      syncMemberProfileInAllGuilds(client, userId).catch(err => {
        console.error(`❌ [Vacation Auto-Clear] Failed to sync profile for ${message.author.tag}:`, err);
      });

      // Emit vacation ended event for dashboard sync
      eventBus.emit(Events.VACATION_ENDED, { userId });

      // Send a welcoming message
      if (message.guild) {
        message.channel.send(`👋 Welcome back, <@${userId}>! Your AFK/Leave status has been automatically cleared. Good to have you back in the Jianghu!`).catch(() => null);
      }
    }
  }

  const pendingList = getAllPendingConversations();
  const existingConvo = pendingList.find(c => c.channel_id === channelId);
  if (existingConvo) {
    addPendingConversation(channelId, userId, existingConvo.username, existingConvo.guild_id);
  }

  // Whitelist / Server Approval Middleware Check
  if (message.guild) {
    const approval = getGuildApproval(message.guildId);
    if (approval.status !== 'approved') {
      const isMentionedOrReply = await isBotMentioned(message, client);
      if (isMentionedOrReply) {
        await message.reply("❌ **This server is not approved yet.** Please ask a guild lead to run `/register` to request access, or ask permission from the guild lead.").catch(() => null);
      }
      return;
    }

    if (!approval.modules.ai) {
      const isMentionedOrReply = await isBotMentioned(message, client);
      if (isMentionedOrReply) {
        await message.reply("❌ The **AI Chatbot module** is currently disabled on this server. Ask a guild lead for permission to enable it.").catch(() => null);
      }
      return;
    }
  }

  // Track user activity for non-contributors to invite API key contributions
  if (userId !== OWNER_ID) {
    const now = Date.now();
    let chatter = activeChatters.get(userId);
    if (!chatter) {
      const lastPrompted = getLastKeyPromptTime(userId);
      chatter = { timestamps: [], lastPrompted: lastPrompted };
      activeChatters.set(userId, chatter);
    }
    chatter.timestamps.push(now);
    
    // Prune timestamps older than 10 minutes
    chatter.timestamps = chatter.timestamps.filter(t => now - t < 10 * 60 * 1000);

    if (chatter.timestamps.length >= 5) {
      const guildId = message.guild?.id || 'DM';
      const lastPrompted = guildId === 'DM' ? chatter.lastPrompted : getLastGuildKeyPromptTime(guildId);

      if (now - lastPrompted >= 60 * 60 * 1000) {
        (async () => {
          try {
            const keys = getContributorKeys(userId);
            const isContributor = (userId === OWNER_ID) || (keys && keys.some(k => k.status === 'ACTIVE'));
            if (!isContributor) {
              // Update cooldowns immediately to avoid race conditions
              if (guildId === 'DM') {
                chatter.lastPrompted = now;
                markKeyPromptSent(userId, now);
              } else {
                markGuildKeyPromptSent(guildId, now);
              }

              // Build key contribution button row
              const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                  .setCustomId(`btn_contribute_key_${userId}`)
                  .setLabel('🔑 Contribute API Key')
                  .setStyle(ButtonStyle.Primary),
                new ButtonBuilder()
                  .setCustomId(`btn_key_help_${userId}`)
                  .setLabel('❓ How to get a Key?')
                  .setStyle(ButtonStyle.Secondary)
              );

              await message.channel.send({
                content: `👋 Hey <@${userId}>! It looks like you've been actively chatting. MoonStomper runs using shared API resources contributed by community members. It would be amazing if you'd like to help keep the bot fast and online by contributing a key using the buttons below or \`/key\`! ❤️`,
                components: [row]
              }).catch(err => console.error(`⚠️ Failed to send key invitation:`, err.message));
            }
          } catch (err) {
            console.error("⚠️ [Key Invitation Error] Failed to process:", err.message);
          }
        })();
      }
    }
  }

  enqueueChannelMessage(channelId, async () => {
    const isDm = !message.guild;
    const username = message.author.username;

    const totalKeys = getAPIKeysPool().length;
    
    // Check if bot was mentioned or replied to
    const isMentionedOrReply = await isBotMentioned(message, client);
    const isMentioned = (message.mentions.users.has(client.user.id) || 
                         message.content.includes(`<@${client.user.id}>`) || 
                         message.content.includes(`<@!${client.user.id}>`)) && 
                         !message.mentions.everyone;
    const isReplyToBot = isMentionedOrReply && !isMentioned;

    // Check if channel is temporarily silenced
    const silenceEnd = channelSilenceEnd.get(channelId);
    const isSilenced = silenceEnd && Date.now() < silenceEnd;
    if (isSilenced && !isMentionedOrReply && !isDm) {
      console.log(`🔇 [Silence Mode] Channel ${channelId} is temporarily silenced. Skipping message.`);
      return;
    }

    // Keywords check for smart passive triggers
    const BOT_KEYWORDS = ['clanker', 'moonstep', 'bot', 'moonstomper', 'stomper', 'robot', 'npc', 'machine', 'ai', 'assistant'];
    const contentLower = message.content.toLowerCase();
    const hasKeyword = BOT_KEYWORDS.some(kw => contentLower.includes(kw));

    // Silence / Unsilence command logic
    const SILENCE_PHRASES = [
      'no need to reply',
      'stop replying',
      'dont reply',
      "don't reply",
      'shut up',
      'be quiet',
      'stop talking',
      'go silent',
      'silence'
    ];
    const isBotAddressed = isDm || isMentionedOrReply || hasKeyword;
    
    // Check for Unsilence command
    const UNSILENCE_PHRASES = ['unmute', 'speak', 'talk', 'unsilence', 'you can reply', 'can reply'];
    const wantsUnsilence = (isMentioned || isDm) && UNSILENCE_PHRASES.some(phrase => contentLower.includes(phrase));
    if (wantsUnsilence && isSilenced) {
      channelSilenceEnd.delete(channelId);
      console.log(`🔊 [Silence Mode] Channel ${channelId} has been unsilenced.`);
      await message.reply("🗣️ **Understood.** I am ready to speak and reply normally again!").catch(() => null);
      return;
    }

    // Check for Silence command
    const wantsSilence = isBotAddressed && SILENCE_PHRASES.some(phrase => contentLower.includes(phrase));
    if (wantsSilence) {
      // Silence for 10 minutes
      channelSilenceEnd.set(channelId, Date.now() + 10 * 60 * 1000);
      console.log(`🔇 [Silence Mode] Activated silence for 10 minutes in channel ${channelId}`);
      await message.reply("🤐 **Got it.** I will remain silent in this channel for the next 10 minutes, unless you directly mention/tag me. 🤫").catch(() => null);
      return;
    }

    // Check if channel is in active follow-up monitoring
    let isFollowUpMessage = false;
    if (activeFollowUpTrack.has(channelId)) {
      isFollowUpMessage = true;
      const remaining = activeFollowUpTrack.get(channelId);
      const updatedRemaining = remaining - 1;
      if (updatedRemaining <= 0) {
        activeFollowUpTrack.delete(channelId);
        console.log(`💬 [Follow-Up Track] Active follow-up expired for channel ${channelId}`);
      } else {
        activeFollowUpTrack.set(channelId, updatedRemaining);
        console.log(`💬 [Follow-Up Track] Channel ${channelId} has ${updatedRemaining} follow-up chats remaining.`);
      }
    }

    const shouldProcess = isDm || isMentionedOrReply || hasKeyword || isFollowUpMessage;

    // ── Stage 0: Zero-cost passive pre-filter ─────────────────────────────
    const isDirectTriggerEarly = isDm || isMentionedOrReply;

    if (!isDirectTriggerEarly && isFollowUpMessage && !hasKeyword && totalKeys < 6) {
      console.log(`⏭️ [Stage 0] Follow-up message with no bot keyword or direct trigger — skipping AI call.`);
      return;
    }

    if (!isDirectTriggerEarly && !hasKeyword && (!isFollowUpMessage || totalKeys < 6)) {
      // No trigger at all — ignore
      return;
    }

    if (shouldProcess) {
      try {
        // isDirectTrigger already declared above

        // LLM Judge Stage 2: classify passive triggers (keywords or follow-ups)
        if (!isDirectTriggerEarly) {
          const keysPool = getAPIKeysPool();
          if (keysPool.length > 0) {
            const buffer = channelRollingBuffer.get(channelId) || [];
            const recent = buffer.slice(0, -1); // exclude current message at the end
            
            const decision = await judgeMessageTrigger(
              { author: message.author.username, content: message.content },
              recent,
              keysPool
            );

            if (decision === 'IGNORE') {
              console.log(`🔇 [LLM Judge] Decision: IGNORE. Skipping reply.`);
              return;
            }
          }
        }

        // Clean content: remove bot mention
        let cleanContent = message.content;
        if (isMentioned) {
          cleanContent = cleanContent.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
        }

        // If empty prompt (only mention/emoji), give default hello
        if (!cleanContent && isMentioned) {
          cleanContent = "hello";
        }

        if (!cleanContent) return;

        // Fetch replied-to message context if this is a reply to another message
        let replyContext = "";
        if (message.reference && message.reference.messageId) {
          try {
            const referencedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
            if (referencedMsg) {
              let refContent = await extractMessageText(referencedMsg, client);
              const refDispName = referencedMsg.member?.displayName || referencedMsg.author.displayName || referencedMsg.author.globalName || referencedMsg.author.username;
              replyContext = `[Replying to ${refDispName} (@${referencedMsg.author.username})'s message: "${refContent || ''}"]\n`;
            }
          } catch (refErr) {
            console.warn('⚠️ [Reply Context] Failed to fetch referenced message:', refErr.message);
          }
        }

        const isDirectTrigger = isDm || isMentionedOrReply;

        // Fetch short-term history directly from the Discord channel for real-time context
        let history = [];
        try {
          let fetchedMessages;
          if (message.reference && message.reference.messageId) {
            // Fetch messages surrounding the replied-to message
            fetchedMessages = await message.channel.messages.fetch({ around: message.reference.messageId, limit: 11 }).catch(() => null);
          } else {
            // Fetch the last 30 messages from the channel
            fetchedMessages = await message.channel.messages.fetch({ limit: 30 }).catch(() => null);
          }

          if (fetchedMessages) {
            const msgsArray = Array.from(fetchedMessages.values()).reverse();
            const precedingMsgs = msgsArray.filter(m => m.id !== message.id);
            
            // Group consecutive unreplied messages from the same author
            let consecutiveMessages = [];
            let i = precedingMsgs.length - 1;
            const timeLimitMs = 60000; // 60 seconds time window
            while (i >= 0) {
              const prevMsg = precedingMsgs[i];
              if (prevMsg.author.id !== message.author.id) {
                break;
              }
              const nextMsgTimestamp = consecutiveMessages.length > 0 
                ? consecutiveMessages[0].createdTimestamp 
                : message.createdTimestamp;
              if (nextMsgTimestamp - prevMsg.createdTimestamp > timeLimitMs) {
                break;
              }
              consecutiveMessages.unshift(prevMsg);
              i--;
            }

            // Append consecutive messages to cleanContent
            if (consecutiveMessages.length > 0) {
              const combinedParts = await Promise.all(consecutiveMessages.map(async m => {
                return await extractMessageText(m, client);
              }));
              
              const filteredParts = combinedParts.filter(Boolean);
              if (filteredParts.length > 0) {
                cleanContent = [...filteredParts, cleanContent].join('\n');
              }
            }

            // The history should only include messages before the consecutive block
            const historyMsgs = precedingMsgs.slice(0, i + 1);
            
            history = await Promise.all(historyMsgs.map(async m => {
              const role = m.author.id === client.user.id ? 'assistant' : 'user';
              let cleanMsgContent = await extractMessageText(m, client);
              const dispName = m.member?.displayName || m.author.displayName || m.author.globalName || m.author.username;
              return {
                role: role,
                userId: m.author.id,
                user_id: m.author.id,
                username: m.author.username,
                displayName: dispName,
                content: cleanMsgContent || ''
              };
            }));
          }
        } catch (historyErr) {
          console.warn('⚠️ [History Fetch] Failed to fetch channel messages from Discord API, falling back to database:', historyErr.message);
          history = getRecentHistory(channelId, 10);
        }

        // Check for audio attachments/voice messages to transcribe
        let transcribedText = null;
        const audioAttachment = message.attachments.find(att => 
          att.contentType?.startsWith('audio/') || 
          att.name?.endsWith('.ogg') || 
          att.name?.endsWith('.mp3') || 
          att.name?.endsWith('.wav') || 
          att.name?.endsWith('.m4a')
        );

        // Check for image attachments in the message to analyze
        const imageAttachment = message.attachments.find(att => att.contentType?.startsWith('image/'));

        // Determine input medium
        let inputMedium = 'text';
        if (audioAttachment) {
          inputMedium = 'voice';
        } else if (imageAttachment) {
          inputMedium = 'image';
        }

        // If it's a media file (not text), send an initial status message
        let statusMsg = null;
        if (inputMedium === 'voice') {
          const text = "👂 *MoonStomper is listening to your voice note...*";
          statusMsg = isDm 
            ? await message.channel.send(text).catch(() => null)
            : await message.reply(text).catch(() => null);
        } else if (inputMedium === 'image') {
          const text = "📸 *MoonStomper is looking at your image...*";
          statusMsg = isDm 
            ? await message.channel.send(text).catch(() => null)
            : await message.reply(text).catch(() => null);
        }

        // Process voice note if present
        if (audioAttachment) {
          try {
            console.log(`🎙️ [Audio] Transcribing voice/audio attachment: ${audioAttachment.name}`);
            await message.channel.sendTyping().catch(() => null);
            const transcription = await transcribeAudio(audioAttachment.url, audioAttachment.contentType || 'audio/ogg');

            if (transcription === null) {
              const blockedMsg = "👂 *A strange silence fills my ears... My listening arts are sealed at the moment. Enable the audio model in your Groq project settings to restore them!*";
              if (statusMsg) {
                await statusMsg.edit(blockedMsg).catch(() => null);
              } else {
                await (isDm ? message.channel.send(blockedMsg) : message.reply(blockedMsg)).catch(() => null);
              }
              return;
            }

            if (transcription && transcription.trim()) {
              console.log(`🎙️ [Audio] Transcribed text: "${transcription}"`);
              transcribedText = transcription;
              
              cleanContent = cleanContent && cleanContent !== "hello"
                ? `${cleanContent} (Spoken Voice Note: "${transcribedText}")`
                : transcribedText;
            }
          } catch (audioErr) {
            console.error('❌ [Audio Error] Failed to transcribe audio:', audioErr.message);
            if (statusMsg) {
              await statusMsg.edit("❌ *I had trouble listening to your voice note. The wind was too loud...*").catch(() => null);
            }
            return;
          }
        }

        // Check for image attachments in the message to analyze
        if (imageAttachment) {
          try {
            const imgNote = await processMessageAttachments(message);
            if (imgNote) {
              cleanContent = cleanContent 
                ? `${cleanContent}\n${imgNote}` 
                : imgNote;
            }
          } catch (imgErr) {
            console.error('❌ [Vision Error] Failed to process image attachment:', imgErr.message);
            if (statusMsg) {
              await statusMsg.edit("❌ *My eyes are clouded, I could not download the image...*").catch(() => null);
            }
          }
        }

        // Strip out injected [READ_FILE:] tags to prevent prompt injection file leakage
        if (cleanContent) {
          cleanContent = cleanContent.replace(/\[READ_FILE:\s*[^\]]+\s*\]/gi, '').trim();
        }

        // Check for Same User Continuation (Optimized Timeout Window: 1 minute instead of 5 minutes)
        const lastReplyObj = lastBotReplies.get(userId);
        let lastBotReply = null;
        if (lastReplyObj && Date.now() - lastReplyObj.timestamp < 60000) { // 1 minute window
          lastBotReply = lastReplyObj.text;
        }

        // Generate response from Groq
        const guildName = message.guild?.name || 'Wanderer Guild';
        const displayName = message.member?.displayName || message.author.displayName || message.author.globalName || message.author.username;
        const botResponse = await runChatWorker(
          userId, 
          { username, displayName }, 
          channelId, 
          replyContext ? `${replyContext}${cleanContent}` : cleanContent, 
          history, 
          guildName, 
          !isDirectTrigger && !isFollowUpMessage,
          null,
          inputMedium,
          true,
          isFollowUpMessage && !isDirectTrigger,
          message.guild?.id || 'DM',
          lastBotReply
        );

        const replyText = botResponse.text;
        if (!replyText || replyText.trim() === '[IGNORE]') {
          if (statusMsg) {
            await statusMsg.delete().catch(() => null);
          }
          return;
        }

        // Show typing briefly for keyword triggers
        if (!isDirectTrigger) {
          await message.channel.sendTyping().catch(() => null);
          await new Promise(r => setTimeout(r, 1200));
        }

        // Build the regenerate button component
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_regenerate_${message.id}_${userId}`)
            .setLabel('🔄 Regenerate')
            .setStyle(ButtonStyle.Secondary)
        );

        // Send the reply
        let replyMsg;
        if (statusMsg) {
          replyMsg = await statusMsg.edit({ content: replyText, components: [row] }).catch(() => null);
        } else {
          if (isDm) {
            replyMsg = await message.channel.send({ content: replyText, components: [row] }).catch(() => null);
          } else {
            replyMsg = await message.reply({ content: replyText, components: [row] }).catch(() => null);
          }
        }

        if (replyMsg) {
          // Reset/extend the follow-up track counter
          const followUpCount = totalKeys >= 6 ? 3 : 2;
          activeFollowUpTrack.set(channelId, followUpCount);
          console.log(`💬 [Follow-Up Track] Set/Reset active follow-up count to ${followUpCount} for channel ${channelId}`);
          
          // Save the bot's last reply
          lastBotReplies.set(userId, { text: replyText, timestamp: Date.now() });

          // Increment personality message count
          try {
            incrementPersonalityMessageCount(userId);
          } catch (pErr) {
            console.error("❌ [Personality Engine] Error incrementing message count:", pErr.message);
          }

          // Queue active conversation for background thinking
          addPendingConversation(channelId, userId, { username, displayName }, message.guild?.id || 'DM');
        }

        // Save user prompt & assistant response to short-term history database
        addHistoryMessage(channelId, userId, username, 'user', cleanContent);
        addHistoryMessage(channelId, client.user.id, client.user.username, 'assistant', replyText, botResponse.modelUsed, botResponse.category);

        // Apply memory updates
        if (botResponse.memoryUpdates) {
          applyMemoryUpdates(userId, botResponse.memoryUpdates, message.guild?.id || 'DM');
        }

        // Asynchronously trigger image generation in the background if requested
        if (botResponse.action === 'TEXT_AND_IMAGE' || botResponse.action === 'IMAGE_ONLY') {
          const imagePrompt = botResponse.imagePrompt;
          if (imagePrompt) {
            (async () => {
              try {
                console.log(`🎨 [Image Gen] Central brain requested image generation for: "${imagePrompt}"`);
                await message.channel.sendTyping().catch(() => null);

                const imageBuffer = await generateImageBuffer(imagePrompt);
                if (imageBuffer) {
                  const attachment = new AttachmentBuilder(imageBuffer, { name: 'moonstomper_creation.png' });
                  const followUpText = `🎨 *A vision of:* **"${imagePrompt.slice(0, 150)}${imagePrompt.length > 150 ? '...' : ''}"**`;
                  
                  if (replyMsg) {
                    await replyMsg.reply({ content: followUpText, files: [attachment] }).catch(() => null);
                  } else {
                    await message.reply({ content: followUpText, files: [attachment] }).catch(() => null);
                  }
                  console.log(`🎨 [Image Gen] Image successfully generated and sent.`);
                } else {
                  console.warn(`⚠️ [Image Gen] Failed to retrieve generated image.`);
                }
              } catch (imageErr) {
                console.error(`❌ [Image Gen Error] Failed to generate/send image:`, imageErr.message);
              }
            })();
          }
        }

      } catch (err) {
        console.error('❌ [Chatbot Error] Failed to handle message:', err);
        if (isMentionedOrReply || isDm) {
          await message.reply("⚔️ *My inner energy is in turmoil... I cannot gather my thoughts right now.* (AI Error)").catch(() => null);
        }
      }
    }
  });
}
