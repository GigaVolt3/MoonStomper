import { EventEmitter } from 'events';

function toText(value) {
  if (value instanceof Error) return value.stack || value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return '[object]';
  }
}

class BotLogger extends EventEmitter {
  constructor() {
    super();
    this.history = [];
    this.maxHistory = 1000;
  }

  _append(type, args) {
    const text = args.map(a => (typeof a === 'string') ? a : toText(a)).join(' ');
    const cleanText = text.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '');
    if (!cleanText.trim()) return;



    const trimmed = cleanText.trim().slice(0, 500);
    const entry = { timestamp: Date.now(), type, content: trimmed };
    this.history.push(entry);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.emit('log', entry);
  }

  log(...args) {
    this._append('info', args);
    console.log(...args);
  }

  info(...args) {
    this._append('info', args);
    console.log(...args);
  }

  warn(...args) {
    this._append('warn', args);
    console.warn(...args);
  }

  error(...args) {
    this._append('error', args);
    console.error(...args);
  }

  getHistory() {
    return [...this.history];
  }
}

export const logger = new BotLogger();
