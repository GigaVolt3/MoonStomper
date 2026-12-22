import _discordPkg from 'discord.js';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder  } = _discordPkg;
import { LRUCache } from 'lru-cache';
import { isBotActive, handleSyncCommand } from '../utils/syncManager.js';
import { waitForDb } from '../utils/dbLock.js';
import {
  saveProfile,
  hasProfile,
  getProfile,
  clearVacationStatus,
  getGuildApproval,
  getLastKeyPromptTime,
  markKeyPromptSent,
  getLastGuildKeyPromptTime,
  markGuildKeyPromptSent
} from '../database/db.js';
import {
  addPendingConversation,
  getAllPendingConversations,
  getContributorKeys,
  addHistoryMessage,
  getRecentHistory,
  incrementPersonalityMessageCount
} from '../database/memoryDb.js';
import { syncMemberProfileInAllGuilds } from '../utils/activeMemberSync.js';
import { isBotMentioned } from '../utils/discordUtils.js';
import { splitDiscordMessage } from '../utils/discordChunk.js';
import { getOrAnalyzeImage, getAPIKeysPool, runChatWorker, generateImageBuffer, judgeMessageTrigger, transcribeAudio } from '../utils/groqChat.js';
import { eventBus, Events } from '../services/eventBus.js';
import { recordMessageActivity } from '../services/discordPresence.js';
import { getBotOwnerId } from '../utils/constants.js';
import { mentionsBotKeyword, parseSilenceCommand } from '../utils/messageClassifier.js';
import { MODEL_TEXT_MENTIONS } from '../utils/discordUtils.js';


const lastBotReplies = new LRUCache({ max: 1000, ttl: 5 * 60 * 1000 });
const activeChatters = new LRUCache({ max: 500, ttl: 10 * 60 * 1000 });


const activeFollowUpTrack = new LRUCache({ max: 200, ttl: 5 * 60 * 1000 });
const channelSilenceEnd = new LRUCache({ max: 200, ttl: 15 * 60 * 1000 });
const channelRollingBuffer = new LRUCache({ max: 200, ttl: 30 * 60 * 1000 });
const processedMessages = new LRUCache({ max: 1000, ttl: 10 * 60 * 1000 });


const channelQueues = new Map();
const CHANNEL_QUEUE_TTL = 15 * 60 * 1000;
const channelQueueLastAccess = new Map();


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

      if (channelQueues.get(channelId) === nextPromise) {
        channelQueues.delete(channelId);
        channelQueueLastAccess.delete(channelId);
      }
    }
  });
  channelQueues.set(channelId, nextPromise);
  return nextPromise;
}


function rememberInChannel(channelId, author, content) {
  const buffer = channelRollingBuffer.get(channelId) || [];
  buffer.push({ author, content });
  if (buffer.length > 6) buffer.shift();
  channelRollingBuffer.set(channelId, buffer);
}

function hasMedia(message) {
  return Array.from(message.attachments?.values?.() || []).some(att =>
    /^(?:audio|image)\//.test(att.contentType || '') || /\.(?:ogg|mp3|wav|m4a)$/i.test(att.name || ''));
}

async function processMessageAttachments(msg) {
  try {
    const imageAttachments = msg.attachments ? Array.from(msg.attachments.values()).filter(att => att.contentType?.startsWith('image/')) : [];
    if (imageAttachments.length === 0) return "";

    const descriptions = [];
    for (const att of imageAttachments) {
      const desc = await getOrAnalyzeImage(att, msg.guild?.id || msg.guildId || null);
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


// `describeImages: false` is for channel history: running OCR and a model over
// every old screenshot would cost up to 30 calls for one "hi".
function canManageServer(message) {
  if (message.author.id === getBotOwnerId()) return true;
  return Boolean(message.member?.permissions?.has?.('ManageGuild'));
}

async function extractMessageText(m, client, { describeImages = true } = {}) {
  if (!m) return "";
  let content = m.content || "";


  if (m.mentions && m.mentions.users && m.mentions.users.has(client.user.id)) {
    content = content.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
  }


  const hasImg = m.attachments && Array.from(m.attachments.values()).some(att => att.contentType?.startsWith('image/'));
  if (hasImg) {
    const imgNote = describeImages ? await processMessageAttachments(m) : '';
    if (imgNote) {
      content = content ? `${content}\n${imgNote}` : imgNote;
    } else {
      content = content ? `${content} [Attached Image]` : `[Attached Image]`;
    }
  }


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






// A user-typed profile-lookup tag must never reach the model as an
// instruction; ownership is still enforced again in groqChat.
export function stripProfileLookupTags(text) {
  return String(text ?? '').replace(/\[(?:READ_FILE|READ_PROFILE):[^\]]*\]/gi, '');
}

function consumeFollowUp(channelId) {
  if (!activeFollowUpTrack.has(channelId)) return;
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

export async function handleMessageCreate(client, message) {



  try {
    if (message?.author && !message.author.bot) {
      recordMessageActivity(message.author.id);
    }
  } catch {}

  if (isBotActive()) {
    await waitForDb();
  }


  if (!isBotActive()) {

    const wasSyncCmd = await handleSyncCommand(message).catch(err => {
      console.error('[SyncManager] Error handling command:', err.message);
      return false;
    });
    if (wasSyncCmd) return;
    return;
  }


  const wasSyncCmd = await handleSyncCommand(message).catch(() => false);
  if (wasSyncCmd) return;


  if (message.author.bot) return;


  if (processedMessages.has(message.id)) {
    console.log(`⚠️ [Message Deduplication] Caught and ignored duplicate messageCreate event for message ID: ${message.id}`);
    return;
  }
  processedMessages.set(message.id, true);


  const channelId = message.channel.id;
  // The queue below may run this message later, after newer ones arrived.
  const recentMessages = [...(channelRollingBuffer.get(channelId) || [])];
  rememberInChannel(channelId, message.author.username, message.content);


  const isDm = !message.guild;
  if (isDm && message.author.id !== getBotOwnerId()) {
    await message.reply("❌ **Private AI chat is restricted.** Please be in a bot's registered server and chat there, or ask the bot owner for permission.").catch(() => null);
    return;
  }


  const userId = message.author.id;
  if (hasProfile(userId)) {
    const profile = getProfile(userId);
    if (profile.vacation?.on_vacation || profile.leave_status?.on_leave) {
      console.log(`👋 [Vacation Auto-Clear] User ${message.author.tag} active in chat. Clearing vacation status.`);

      clearVacationStatus(userId, profile.username || message.author.username);


      syncMemberProfileInAllGuilds(client, userId).catch(err => {
        console.error(`❌ [Vacation Auto-Clear] Failed to sync profile for ${message.author.tag}:`, err);
      });


      eventBus.emit(Events.VACATION_ENDED, { userId });
    }
  }

  const pendingList = getAllPendingConversations();
  const existingConvo = pendingList.find(c => c.channel_id === channelId);
  if (existingConvo) {
    // Restart the quiet timer but keep whose conversation it is. Swapping in
    // the latest speaker's id stored one person's facts on another's record.
    addPendingConversation(channelId, existingConvo.user_id, existingConvo.username, existingConvo.guild_id);
  }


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



  enqueueChannelMessage(channelId, async () => {
    const isDm = !message.guild;
    const username = message.author.username;

    const totalKeys = getAPIKeysPool(message.guild?.id || null).length;


    const isMentionedOrReply = await isBotMentioned(message, client);
    const isMentioned = (message.mentions.users.has(client.user.id) ||
                         message.content.includes(`<@${client.user.id}>`) ||
                         message.content.includes(`<@!${client.user.id}>`)) &&
                         !message.mentions.everyone;
    const isReplyToBot = isMentionedOrReply && !isMentioned;


    const silenceEnd = channelSilenceEnd.get(channelId);
    const isSilenced = silenceEnd && Date.now() < silenceEnd;
    if (isSilenced && !isMentionedOrReply && !isDm) {
      console.log(`🔇 [Silence Mode] Channel ${channelId} is temporarily silenced. Skipping message.`);
      return;
    }


    const hasKeyword = mentionsBotKeyword(message.content);
    const silenceCommand = parseSilenceCommand(message.content, { direct: isDm || isMentionedOrReply });

    if (silenceCommand === 'unsilence' && isSilenced && (isMentionedOrReply || isDm)) {
      channelSilenceEnd.delete(channelId);
      console.log(`🔊 [Silence Mode] Channel ${channelId} has been unsilenced.`);
      await message.reply("🗣️ **Understood.** I am ready to speak and reply normally again!").catch(() => null);
      return;
    }


    if (silenceCommand === 'silence') {

      channelSilenceEnd.set(channelId, Date.now() + 10 * 60 * 1000);
      console.log(`🔇 [Silence Mode] Activated silence for 10 minutes in channel ${channelId}`);
      await message.reply("🤐 **Got it.** I will remain silent in this channel for the next 10 minutes, unless you directly mention/tag me. 🤫").catch(() => null);
      return;
    }


    // Only flag the follow-up here. The counter is spent below, once the message
    // is really looked at: a message skipped for too few keys costs nothing.
    const isFollowUpMessage = activeFollowUpTrack.has(channelId);

    const shouldProcess = isDm || isMentionedOrReply || hasKeyword || isFollowUpMessage;


    const isDirectTriggerEarly = isDm || isMentionedOrReply;

    if (!isDirectTriggerEarly && isFollowUpMessage && !hasKeyword && totalKeys < 6) {
      console.log(`⏭️ [Stage 0] Follow-up message with no bot keyword or direct trigger — skipping AI call.`);
      return;
    }

    if (!isDirectTriggerEarly && !hasKeyword && (!isFollowUpMessage || totalKeys < 6)) {

      return;
    }

    if (shouldProcess) {
      try {



        // Spent before the judge decides. Otherwise a channel full of messages for
        // other people would keep the window open and pay for a check each time.
        if (isFollowUpMessage) consumeFollowUp(channelId);

        if (!isDirectTriggerEarly) {
          const keysPool = getAPIKeysPool(message.guild?.id || null);
          if (keysPool.length > 0) {
            const decision = await judgeMessageTrigger(
              { author: message.author.username, content: message.content },
              recentMessages,
              keysPool
            );

            if (decision === 'IGNORE') {
              console.log(`🔇 [LLM Judge] Decision: IGNORE. Skipping reply.`);
              return;
            }
          }
        }


        let cleanContent = message.content;
        if (isMentioned) {
          cleanContent = cleanContent.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
        }


        if (!cleanContent && isMentioned) {
          cleanContent = "hello";
        }

        if (!cleanContent && !hasMedia(message)) return;


        let replyContext = "";
        if (message.reference && message.reference.messageId) {
          try {
            const referencedMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
            if (referencedMsg) {
              let refContent = await extractMessageText(referencedMsg, client);
              const refDispName = referencedMsg.member?.displayName || referencedMsg.author.displayName || referencedMsg.author.globalName || referencedMsg.author.username;
              replyContext = `[Replying to ${refDispName} (@${referencedMsg.author.username})'s message: "${stripProfileLookupTags(refContent || '')}"]\n`;
            }
          } catch (refErr) {
            console.warn('⚠️ [Reply Context] Failed to fetch referenced message:', refErr.message);
          }
        }

        const isDirectTrigger = isDm || isMentionedOrReply;


        let history = [];
        try {
          let fetchedMessages;
          if (message.reference && message.reference.messageId) {

            fetchedMessages = await message.channel.messages.fetch({ around: message.reference.messageId, limit: 11 }).catch(() => null);
          } else {

            fetchedMessages = await message.channel.messages.fetch({ limit: 30 }).catch(() => null);
          }

          if (fetchedMessages) {
            const msgsArray = Array.from(fetchedMessages.values()).reverse();
            const precedingMsgs = msgsArray.filter(m => m.id !== message.id);


            let consecutiveMessages = [];
            let i = precedingMsgs.length - 1;
            const timeLimitMs = 60000;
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



            if (consecutiveMessages.length > 0) {
              const { pooledMap: _pm1 } = await import('../utils/bounded.js');
              const combinedParts = await _pm1(consecutiveMessages, async m => {
                // History stays text-only: never OCR older screenshots here.
                return await extractMessageText(m, client, { describeImages: false });
              }, 3);

              const filteredParts = combinedParts.filter(Boolean);
              if (filteredParts.length > 0) {
                cleanContent = [...filteredParts, cleanContent].join('\n');
              }
            }


            const historyMsgs = precedingMsgs.slice(0, i + 1);

            const { pooledMap: _pm2 } = await import('../utils/bounded.js');
            history = await _pm2(historyMsgs, async m => {
              const role = m.author.id === client.user.id ? 'assistant' : 'user';
              let cleanMsgContent = await extractMessageText(m, client, { describeImages: false });
              const dispName = m.member?.displayName || m.author.displayName || m.author.globalName || m.author.username;
              return {
                role: role,
                userId: m.author.id,
                user_id: m.author.id,
                username: m.author.username,
                displayName: dispName,
                content: stripProfileLookupTags(cleanMsgContent || '')
              };
            }, 3);
          }
        } catch (historyErr) {
          console.warn('⚠️ [History Fetch] Failed to fetch channel messages from Discord API, falling back to database:', historyErr.message);
          history = getRecentHistory(channelId, 10).map(h => ({ ...h, content: stripProfileLookupTags(h.content || '') }));
        }


        let transcribedText = null;
        const audioAttachment = message.attachments.find(att =>
          att.contentType?.startsWith('audio/') ||
          att.name?.endsWith('.ogg') ||
          att.name?.endsWith('.mp3') ||
          att.name?.endsWith('.wav') ||
          att.name?.endsWith('.m4a')
        );


        const imageAttachment = message.attachments.find(att => att.contentType?.startsWith('image/'));


        let inputMedium = 'text';
        if (audioAttachment) {
          inputMedium = 'voice';
        } else if (imageAttachment) {
          inputMedium = 'image';
        }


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


        if (audioAttachment) {
          try {
            console.log(`🎙️ [Audio] Transcribing voice/audio attachment: ${audioAttachment.name}`);
            await message.channel.sendTyping().catch(() => null);
            const transcription = await transcribeAudio(audioAttachment.url, audioAttachment.contentType || 'audio/ogg', message.guild?.id || null);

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
            } else if (!cleanContent) {
              const silentMsg = "👂 *I could not make out any words in that voice note.*";
              await (statusMsg ? statusMsg.edit(silentMsg) : message.reply(silentMsg)).catch(() => null);
              return;
            }
          } catch (audioErr) {
            console.error('❌ [Audio Error] Failed to transcribe audio:', audioErr.message);
            if (statusMsg) {
              await statusMsg.edit("❌ *I had trouble listening to your voice note. The wind was too loud...*").catch(() => null);
            }
            return;
          }
        }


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


        if (cleanContent) {
          cleanContent = stripProfileLookupTags(cleanContent).trim();
        }


        const lastReplyObj = lastBotReplies.get(userId);
        let lastBotReply = null;
        if (lastReplyObj && Date.now() - lastReplyObj.timestamp < 60000) {
          lastBotReply = lastReplyObj.text;
        }


        const guildName = message.guild?.name || 'Member Guild';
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
          lastBotReply,
          false,
          { canManageServerFacts: canManageServer(message) }
        );

        const replyText = botResponse.text;
        if (!replyText || replyText.trim() === '[IGNORE]') {
          if (statusMsg) {
            await statusMsg.delete().catch(() => null);
          }
          return;
        }


        if (!isDirectTrigger) {
          await message.channel.sendTyping().catch(() => null);
          await new Promise(r => setTimeout(r, 1200));
        }


        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_regenerate_${message.id}_${userId}`)
            .setLabel('Regenerate')
            .setStyle(ButtonStyle.Secondary)
        );





        const replyChunks = splitDiscordMessage(replyText);
        let replyMsg;
        if (statusMsg) {
          replyMsg = await statusMsg.edit({ content: replyChunks[0], components: [row], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
        } else {
          if (isDm) {
            replyMsg = await message.channel.send({ content: replyChunks[0], components: [row], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
          } else {
            replyMsg = await message.reply({ content: replyChunks[0], components: [row], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
          }
        }
        for (let i = 1; i < replyChunks.length && replyMsg; i++) {
          await message.channel.send({ content: replyChunks[i], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
        }

        if (replyMsg) {

          const followUpCount = totalKeys >= 6 ? 3 : 2;
          activeFollowUpTrack.set(channelId, followUpCount);
          console.log(`💬 [Follow-Up Track] Set/Reset active follow-up count to ${followUpCount} for channel ${channelId}`);


          lastBotReplies.set(userId, { text: replyText, timestamp: Date.now() });
          rememberInChannel(channelId, 'MoonStomper', replyText);


          try {
            incrementPersonalityMessageCount(userId);
          } catch (pErr) {
            console.error("❌ [Personality Engine] Error incrementing message count:", pErr.message);
          }


          addPendingConversation(channelId, userId, { username, displayName }, message.guild?.id || 'DM');
        }


        addHistoryMessage(channelId, userId, username, 'user', cleanContent);
        addHistoryMessage(channelId, client.user.id, client.user.username, 'assistant', replyText, botResponse.modelUsed, botResponse.category);






        if (imageAttachment) {
          (async () => {
            try {
              const { processKnowledgeDiscovery } = await import('../services/knowledgeEngine.js');
              const factsMatch = cleanContent.match(/(?:Attack|Crit|Affinity|Momentum|Tier|Breakthrough|Rarity|Level)[^.,;\n]+/gi);
              if (factsMatch && factsMatch.length > 0) {
                const facts = factsMatch.map(f => {
                  const parts = f.split(/[:=]/);
                  return {
                    entityName: 'Where Winds Meet Gear',
                    fieldName: parts[0]?.trim() || 'Stat',
                    observedValue: parts[1]?.trim() || f.trim(),
                    // Read by an AI from a picture: needs a second person to agree.
                    confidence: 0.8,
                    rawReason: `Extracted from screenshot uploaded by @${username}`
                  };
                });
                await processKnowledgeDiscovery({
                  facts,
                  sourceMeta: {
                    sourceType: 'screenshot',
                    userId,
                    username,
                    channelId,
                    messageId: message.id,
                    imageUrl: imageAttachment.url
                  }
                });
              }
            } catch (kErr) {
              console.warn('⚠️ [Knowledge Discovery] Background discovery error:', kErr.message);
            }
          })();
        }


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
                    await replyMsg.reply({ content: followUpText, files: [attachment], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
                  } else {
                    await message.reply({ content: followUpText, files: [attachment], allowedMentions: MODEL_TEXT_MENTIONS }).catch(() => null);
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
