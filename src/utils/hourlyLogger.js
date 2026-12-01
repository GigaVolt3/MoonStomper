import { isBotActive } from './syncManager.js';

const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;
let hourlyLogs = [];

function captureLog(level, args) {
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
      hourlyLogs.push(`[${new Date().toISOString()}] [${level}] ${msg}`);
    } else if (hourlyLogs.length === 5000) {
      hourlyLogs.push(`[${new Date().toISOString()}] [SYSTEM] Max hourly log limit reached. Truncating...`);
    }
  } catch (e) {

  }
}

// Override global console methods to capture logs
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

export function startHourlyLogger(client) {
  const HOURLY_INTERVAL = 60 * 60 * 1000;
  const CHANNEL_ID = '1525363772632469654';

  setInterval(async () => {
    if (!isBotActive()) return;
    if (hourlyLogs.length === 0) return;
    const logContent = hourlyLogs.join('\n');
    hourlyLogs = [];

    try {
      const channel = await client.channels.fetch(CHANNEL_ID);
      if (channel && channel.isTextBased()) {
        const buffer = Buffer.from(logContent, 'utf-8');
        const { AttachmentBuilder } = (await import('discord.js')).default;
        const attachment = new AttachmentBuilder(buffer, { name: `bot_logs_${new Date().toISOString().replace(/:/g, '-')}.txt` });
        await channel.send({ content: 'hourly bot logs:', files: [attachment] });
      }
    } catch (err) {
      originalError('❌ [HourlyLogger] Failed to send hourly logs:', err.message);
    }
  }, HOURLY_INTERVAL);
}
