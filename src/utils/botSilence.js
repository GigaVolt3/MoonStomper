/**
 * Global "Bot Silent Mode" — blocks ALL outbound Discord messages while the
 * bot keeps running (commands, schedulers, DB syncs all continue).
 *
 * State sources (merged):
 *   1. `system_stats.silent_mode` in the LOCAL SQLite DB (written by the
 *      dashboard control action; refreshed for standby hosts by GitHub
 *      restores).
 *   2. Control file `src/database/.bot_control.json` — written by the
 *      dashboard, read by the bot in near-real-time (same filesystem on
 *      a host; single-process deployment reads its own writes).
 *
 * The bot process polls the control file (3s) and its own system_stats (30s)
 * and flips an in-memory flag. Discord.js send methods are monkey-patched so
 * every outbound path (channel.send, user.send, reply, edit, interaction
 * replies, webhooks) short-circuits with a silent stub while enabled.
 */

import fs from 'fs';
import path from 'path';
import _discordPkg from 'discord.js';
import { db as memoryDb } from '../database/memoryDb.js';

const CONTROL_FILE = path.join(process.cwd(), 'src', 'database', '.bot_control.json');

let silent = false;
let watcherStarted = false;
let guardInstalled = false;
const stateListeners = new Set();


export function isBotSilent() {
  return silent;
}


export function onSilenceChange(listener) {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}






export function writeBotControlFile(enabled) {
  try {
    fs.mkdirSync(path.dirname(CONTROL_FILE), { recursive: true });
    const tmp = `${CONTROL_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ silent: Boolean(enabled), updatedAt: Date.now() }));
    fs.renameSync(tmp, CONTROL_FILE);
    return true;
  } catch (e) {
    console.error('[BotSilence] Failed to write control file:', e.message);
    return false;
  }
}

function readDbSilence() {
  try {
    const row = memoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'silent_mode'").get();
    return row ? row.stat_value === 'true' : false;
  } catch {
    return false;
  }
}

function applySilent(next, source) {
  next = Boolean(next);
  if (next !== silent) {
    silent = next;
    console.log(`[BotSilence] ${next ? 'SILENT MODE ON' : 'silent mode OFF'} (${source}) — outbound Discord messages ${next ? 'suppressed' : 'restored'}.`);
    for (const fn of stateListeners) {
      try { fn(next); } catch {}
    }
  }
  if (next !== readDbSilence()) {
    try {
      memoryDb.prepare(`
        INSERT INTO system_stats (stat_key, stat_value) VALUES ('silent_mode', ?)
        ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
      `).run(next ? 'true' : 'false');
    } catch {}
  }
}





export function startSilenceWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;

  const refreshFile = () => {
    if (!fs.existsSync(CONTROL_FILE)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(CONTROL_FILE, 'utf8'));
      applySilent(Boolean(raw && raw.silent), 'control file');
    } catch (e) {
      console.warn('[BotSilence] Bad control file payload:', e.message);
    }
  };

  refreshFile();
  try {
    fs.watchFile(CONTROL_FILE, { interval: 3000 }, refreshFile);
  } catch (e) {
    console.warn('[BotSilence] watchFile failed, falling back to interval poll:', e.message);
    setInterval(refreshFile, 5000);
  }

  setInterval(() => {
    applySilent(readDbSilence(), 'system_stats');
  }, 30000);
}

function stubMessage(channel) {
  const id = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const guild = channel && channel.guild ? channel.guild : null;
  const make = () => msg;
  const msg = {
    id,
    channel: channel || null,
    guild,
    author: null,
    content: '',
    embeds: [],
    components: [],
    createdTimestamp: Date.now(),
    edit: make, delete: make, react: make, reply: make,
    pin: make, unpin: make, fetch: make, crosspost: make,
    startThread: make,
    awaitReactions: async () => new Map(),
    createReactionCollector: () => ({ on: make, once: make, stop: () => {}, emit: () => {} }),
    createMessageComponentCollector: () => ({ on: make, once: make, stop: () => {}, emit: () => {} }),
  };
  return msg;
}

function wrapSendMethod(cls, method, stubFn) {
  const proto = cls && cls.prototype;
  if (!proto || typeof proto[method] !== 'function' || proto[method].__msSilentWrapped) return;
  const original = proto[method];
  const wrapped = function (...args) {
    if (silent) {
      const stub = stubFn ? stubFn(this, args) : undefined;
      return stub === undefined ? Promise.resolve(undefined) : Promise.resolve(stub);
    }
    return original.apply(this, args);
  };
  wrapped.__msSilentWrapped = true;
  proto[method] = wrapped;
}






export function installBotSilenceGuard() {
  if (guardInstalled) return;
  guardInstalled = true;

  for (const name of ['TextChannel', 'NewsChannel', 'ThreadChannel', 'DMChannel', 'PartialGroupDMChannel']) {
    wrapSendMethod(_discordPkg[name], 'send', (self) => stubMessage(self));
  }
  wrapSendMethod(_discordPkg.User, 'send', () => stubMessage(null));
  wrapSendMethod(_discordPkg.GuildMember, 'send', () => stubMessage(null));
  wrapSendMethod(_discordPkg.Message, 'reply', (self) => stubMessage(self && self.channel));
  wrapSendMethod(_discordPkg.Message, 'edit', () => undefined);
  wrapSendMethod(_discordPkg.Message, 'followUp', (self) => stubMessage(self && self.channel));
  for (const name of ['CommandInteraction', 'MessageComponentInteraction', 'ModalSubmitInteraction']) {
    const cls = _discordPkg[name];
    for (const m of ['reply', 'followUp', 'editReply', 'update', 'deferReply', 'deferUpdate', 'fetchReply']) {
      wrapSendMethod(cls, m, (self) => stubMessage(self && self.channel));
    }
  }
  wrapSendMethod(_discordPkg.Webhook, 'send', () => stubMessage(null));
  wrapSendMethod(_discordPkg.Webhook, 'editMessage', () => undefined);

  console.log('[BotSilence] Outbound message guard installed.');
}