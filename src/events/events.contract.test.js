import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const EVENT_FILES = fs
  .readdirSync(HERE)
  .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
  .sort();


const EXPECTED = {
  'dashboardEvents.js': { setupDashboardEvents: 1 },
  'guildEvents.js': {
    registerGuildEvents: 1,
    sendPendingWelcomeDMs: 1,
    sendPendingGameUsernameDMs: 1,
    sendWelcomeDm: 1,
    sendGameUsernameRequestDm: 2,
  },
  'interactionCreate.js': { handleInteractionCreate: 2 },
  'messageCreate.js': { handleMessageCreate: 2 },
};


const LOADER_EXPORTS = [
  'handleMessageCreate',
  'handleInteractionCreate',
  'registerGuildEvents',
  'sendPendingWelcomeDMs',
  'sendPendingGameUsernameDMs',
  'setupDashboardEvents',
];

const modules = new Map();

beforeAll(async () => {
  for (const file of EVENT_FILES) {
    modules.set(file, await import( pathToFileURL(path.join(HERE, file)).href));
  }
});

describe('event modules', () => {
  it('covers every event file found in the directory', () => {
    expect(EVENT_FILES).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(EVENT_FILES)('%s imports without a live client and exports the loader names', (file) => {
    const mod = modules.get(file);
    expect(mod, `${file}: module did not import`).toBeTruthy();

    for (const [name, arity] of Object.entries(EXPECTED[file])) {
      expect(typeof mod[name], `${file}: expected export "${name}" to be a function`).toBe('function');
      expect(mod[name].length, `${file}: "${name}" arity changed (loader calls it with ${arity} args)`).toBe(arity);
    }
  });

  it('keeps every gateway loader export wired in index.js and bot.js', () => {
    const indexSrc = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
    const botSrc = fs.readFileSync(path.join(ROOT, 'bot.js'), 'utf8');

    for (const name of LOADER_EXPORTS) {
      expect(
        indexSrc.includes(name) || botSrc.includes(name),
        `${name} is exported but no loader references it`
      ).toBe(true);
    }


    expect(indexSrc).toContain("client.on('messageCreate'");
    expect(indexSrc).toContain("client.on('interactionCreate'");
    expect(botSrc).toContain("client.on('messageCreate'");
    expect(botSrc).toContain("client.on('interactionCreate'");
  });

  it('keeps import-time side effects client-free (bare import was enough)', () => {



    for (const mod of modules.values()) {
      expect(mod.default).toBeUndefined();
    }
  });
});
