import { isBotActive } from './syncManager.js';

const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;
let hourlyLogs = [];
let timer = null;

const MAX_LINE_CHARS = 1000;
const SECRET_PATTERNS = [
  /\bgsk_[A-Za-z0-9]{10,}/g,
  /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{10,}/g,
  /\brnd_[A-Za-z0-9]{10,}/g,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /\b[MNO][\w-]{22,}\.[\w-]{6}\.[\w-]{25,}/g,
  /(?<=\bBearer\s)[\w.~+/-]+=*/gi,
  /(?<=["']?(?:password|secret|token|api_?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi
];

/** These lines leave the server as a file in Discord, so keys must not be in them. */
export function redactLogLine(text) {
  let out = String(text);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '[removed]');
  return out.length > MAX_LINE_CHARS ? `${out.slice(0, MAX_LINE_CHARS)}...` : out;
}

export function logChannelId() {
  return String(process.env.LOG_CHANNEL_ID || '').trim();
}

function captureLog(level, args) {
  // Opt-in only: without LOG_CHANNEL_ID nothing is buffered or sent anywhere.
  if (!logChannelId()) return;
  try {
    const msg = args.map(a => {
      if (typeof a === 'object') {
        if (a instanceof Error) return a.stack;
        try {
          return JSON.stringify(a);
        } catch (e) {
          return '[Unserializable Object]';
        }
      }
      return String(a);
    }).join(' ');

    if (hourlyLogs.length < 5000) {
      hourlyLogs.push(`[${new Date().toISOString()}] [${level}] ${redactLogLine(msg)}`);
    } else if (hourlyLogs.length === 5000) {
      hourlyLogs.push(`[${new Date().toISOString()}] [SYSTEM] Max hourly log limit reached. Truncating...`);
    }
  } catch (e) {

  }
}

console.log = function(...args) {
  originalLog.apply(console, args);
  captureLog('INFO', args);
};
console.error = function(...args) {
  originalError.apply(console, args);
  captureLog('ERROR', args);
};
console.warn = function(...args) {
  originalWarn.apply(console, args);
  captureLog('WARN', args);
};

export async function flushHourlyLogs(client) {
  const CHANNEL_ID = logChannelId();
  if (!CHANNEL_ID || !client) return false;
  if (hourlyLogs.length === 0) return false;
  const sending = hourlyLogs;
  const logContent = sending.join('\n');
  hourlyLogs = [];

  try {
    const channel = await client.channels.fetch(CHANNEL_ID);
    if (channel && channel.isTextBased()) {
      const buffer = Buffer.from(logContent, 'utf-8');
      const { AttachmentBuilder } = (await import('discord.js')).default;
      const attachment = new AttachmentBuilder(buffer, { name: `bot_logs_${new Date().toISOString().replace(/:/g, '-')}.txt` });
      await channel.send({ content: 'hourly bot logs:', files: [attachment] });
    }
    return true;
  } catch (err) {
    hourlyLogs = [...sending, ...hourlyLogs].slice(-5000);
    originalError('❌ [HourlyLogger] Failed to send hourly logs:', err.message);
    return false;
  }
}

export function startHourlyLogger(client) {
  const HOURLY_INTERVAL = 60 * 60 * 1000;
  if (!logChannelId()) return;

  if (timer) return;
  timer = setInterval(async () => {
    if (!isBotActive()) return;
    await flushHourlyLogs(client);
  }, HOURLY_INTERVAL);
  timer.unref?.();
}
