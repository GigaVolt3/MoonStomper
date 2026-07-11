import _discordPkg from 'discord.js';
const { AttachmentBuilder  } = _discordPkg;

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
    // Keep it reasonable in memory, e.g., max 50000 lines just in case spam happens
    if (hourlyLogs.length < 50000) {
      hourlyLogs.push(`[${new Date().toISOString()}] [${level}] ${msg}`);
    } else if (hourlyLogs.length === 50000) {
      hourlyLogs.push(`[${new Date().toISOString()}] [SYSTEM] Max hourly log limit reached. Truncating...`);
    }
  } catch (e) {
    // ignore errors during capture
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
    if (hourlyLogs.length === 0) return;
    const logContent = hourlyLogs.join('\n');
    hourlyLogs = []; // Reset for the next hour
    
    try {
      const channel = await client.channels.fetch(CHANNEL_ID);
      if (channel && channel.isTextBased()) {
        const buffer = Buffer.from(logContent, 'utf-8');
        const attachment = new AttachmentBuilder(buffer, { name: `bot_logs_${new Date().toISOString().replace(/:/g, '-')}.txt` });
        await channel.send({ content: 'hourly bot logs:', files: [attachment] });
      }
    } catch (err) {
      originalError('❌ [HourlyLogger] Failed to send hourly logs:', err.message);
    }
  }, HOURLY_INTERVAL);
}
