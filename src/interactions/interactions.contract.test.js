import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const INTERACTION_FILES = fs
  .readdirSync(HERE)
  .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
  .sort();

const EXPECTED = {
  'buttons.js': { handleButton: 1, getInnerWaysComponents: 2 },
  'selects.js': { handleSelect: 1, updateOriginalProfileMessage: 3 },
  'modals.js': { handleModal: 1 },
  'rewardInteraction.js': { handleRewardInteraction: 1 },
  'eventsInteraction.js': {
    handleEventButton: 1,
    handleEventModal: 1,
    handleEventIgnModal: 1,
    handleEventWizardSelect: 1,
    handleEventSignupSelect: 1,
    handleEventRoleSelect: 1,
    handleTournamentDeclareMatchSelect: 1,
    handleTournamentSetWinnerSelect: 1,
    showIgnModalForEvent: 3,
  },
};


const DISPATCHERS = {
  'buttons.js': ['handleButton'],
  'selects.js': ['handleSelect'],
  'modals.js': ['handleModal'],
  'rewardInteraction.js': ['handleRewardInteraction'],
  'eventsInteraction.js': [
    'handleEventButton',
    'handleEventModal',
    'handleEventIgnModal',
    'handleEventWizardSelect',
    'handleEventSignupSelect',
    'handleEventRoleSelect',
    'handleTournamentDeclareMatchSelect',
    'handleTournamentSetWinnerSelect',
  ],
};

const modules = new Map();
const sources = new Map();

beforeAll(async () => {
  for (const file of INTERACTION_FILES) {
    sources.set(file, fs.readFileSync(path.join(HERE, file), 'utf8'));
    modules.set(file, await import( pathToFileURL(path.join(HERE, file)).href));
  }
});


function functionBody(src, name) {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => new RegExp(`function\\s+${name}\\s*\\(`).test(l));
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && /^\}\s*$/.test(l));
  return lines.slice(start, end === -1 ? lines.length : end + 1).join('\n');
}


function ifConditions(body) {
  const out = [];
  let idx = 0;
  while ((idx = body.indexOf('if (', idx)) !== -1) {
    const open = idx + 3;
    let depth = 0;
    let quote = null;
    let i = open;
    for (; i < body.length; i++) {
      const c = body[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) break; }
    }
    out.push(body.slice(open + 1, i));
    idx = i + 1;
  }
  return out;
}


function dispatchedPrefixes(body) {
  const byPrefix = new Map();
  ifConditions(body).forEach((cond, condIndex) => {
    const re = /(?<![!])\b(?:customId|interaction\.customId)\.startsWith\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (const m of cond.matchAll(re)) {
      if (!byPrefix.has(m[1])) byPrefix.set(m[1], new Set());
      byPrefix.get(m[1]).add(condIndex);
    }
  });
  return byPrefix;
}

describe('interaction modules', () => {
  it('covers every interaction file found in the directory', () => {
    expect(INTERACTION_FILES).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(INTERACTION_FILES)('%s imports without a client and exports the dispatch names', (file) => {
    const mod = modules.get(file);
    for (const [name, arity] of Object.entries(EXPECTED[file])) {
      expect(typeof mod[name], `${file}: expected export "${name}" to be a function`).toBe('function');
      expect(mod[name].length, `${file}: "${name}" arity changed`).toBe(arity);
    }
  });

  it('keeps interactionCreate.js wired to the three entry points', () => {
    const src = fs.readFileSync(path.join(ROOT, 'events', 'interactionCreate.js'), 'utf8');
    expect(src).toContain("import { handleButton } from '../interactions/buttons.js'");
    expect(src).toContain("import { handleSelect } from '../interactions/selects.js'");
    expect(src).toContain("import { handleModal } from '../interactions/modals.js'");
    expect(src).toContain('handleButton(interaction)');
    expect(src).toContain('handleSelect(interaction)');
    expect(src).toContain('handleModal(interaction)');
  });

  it('keeps the lazy event-wizard handlers wired from the dispatch modules', () => {
    const sources = ['buttons.js', 'selects.js', 'modals.js']
      .map((f) => fs.readFileSync(path.join(HERE, f), 'utf8'))
      .join('\n');
    for (const name of [
      'handleEventButton',
      'handleEventModal',
      'handleEventWizardSelect',
      'handleEventSignupSelect',
      'handleEventRoleSelect',
      'handleTournamentDeclareMatchSelect',
      'handleTournamentSetWinnerSelect',
    ]) {
      expect(sources, `${name} is exported but never lazily imported`).toContain(name);
    }
  });

  it.each(Object.entries(DISPATCHERS))('%s never dispatches the same prefix twice', (file, handlers) => {
    for (const name of handlers) {
      const body = functionBody(sources.get(file), name);
      expect(body, `${file}: could not locate ${name}`).toBeTruthy();

      const prefixes = dispatchedPrefixes(body);
      for (const [prefix, conditions] of prefixes) {
        expect(prefix.trim(), `${file}#${name}: empty customId prefix`).not.toBe('');


        expect(
          conditions.size,
          `${file}#${name}: customId prefix "${prefix}" is dispatched from ${conditions.size} different branches`
        ).toBe(1);
      }
    }
  });
});
