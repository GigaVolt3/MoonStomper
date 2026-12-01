import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COMMAND_FILES = fs
  .readdirSync(HERE)
  .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
  .sort();
const COMMAND_NAMES = COMMAND_FILES.map((f) => f.replace(/\.js$/, ''));

const modules = new Map();

beforeAll(async () => {
  for (const file of COMMAND_FILES) {

    modules.set(file, await import( pathToFileURL(path.join(HERE, file)).href));
  }
});

const json = (file) => modules.get(file).data.toJSON();


function walkOptions(options, file, trail) {
  if (!options || options.length === 0) return;
  const seen = new Set();
  let optionalSeen = false;

  for (const opt of options) {
    const where = `${file} ${trail}/${opt.name}`;
    expect(opt.name, `${where}: option name missing`).toBeTruthy();
    expect(seen.has(opt.name), `${where}: duplicate option name`).toBe(false);
    seen.add(opt.name);



    const required = opt.required === true;
    if (!required) optionalSeen = true;
    expect(
      required && optionalSeen,
      `${where}: required option after an optional one (Discord rejects this)`
    ).toBe(false);

    if (opt.options) walkOptions(opt.options, file, `${trail}/${opt.name}`);
  }
}

describe('slash command modules', () => {
  it('covers every command file found in the directory', () => {
    expect(COMMAND_FILES.length).toBeGreaterThan(0);
    expect([...modules.keys()].sort()).toEqual(COMMAND_FILES);
  });

  it.each(COMMAND_FILES)('%s exports data + execute and imports without a client', (file) => {
    const mod = modules.get(file);
    expect(typeof mod.data, `${file}: data export missing`).not.toBe('undefined');
    expect(typeof mod.data.toJSON, `${file}: data is not a builder (no toJSON)`).toBe('function');
    expect(typeof mod.execute, `${file}: execute export missing`).toBe('function');

    expect(mod.execute.length, `${file}: execute must accept the interaction`).toBeGreaterThanOrEqual(1);
  });

  it.each(COMMAND_FILES)('%s has a valid chat-input name and description', (file) => {
    const j = json(file);
    expect(j.name, `${file}: empty command name`).toBeTruthy();
    expect(j.name, `${file}: slash names must be lowercase`).toBe(j.name.toLowerCase());
    expect(j.name, `${file}: invalid slash-name characters`).toMatch(/^[a-z0-9_-]+$/);
    expect(j.description, `${file}: empty description`).toBeTruthy();
    expect(j.type, `${file}: not a CHAT_INPUT command`).toBe(1);
  });

  it.each(COMMAND_FILES)('%s has unique option names and required-before-optional', (file) => {
    walkOptions(json(file).options, file, json(file).name);
  });

  it('registers every command name exactly once across all commands', () => {
    const names = COMMAND_FILES.map((f) => json(f).name);
    expect(names).toHaveLength(COMMAND_FILES.length);
    expect(new Set(names).size, `duplicate slash-command name in: ${names.join(', ')}`).toBe(names.length);
  });
});

describe('manifest / register-commands consistency', () => {
  const manifestPath = path.join(HERE, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  it('has one manifest entry per command module, keyed by file', () => {
    const entryFiles = manifest.map((m) => path.basename(m.file)).sort();
    expect(entryFiles).toEqual(COMMAND_FILES);
  });

  it.each(COMMAND_FILES)('%s: manifest entry matches the live builder', (file) => {
    const entry = manifest.find((m) => path.basename(m.file) === file);
    expect(entry, `${file}: no manifest entry (run scripts/build-command-manifest.mjs)`).toBeTruthy();
    expect(entry.name).toBe(json(file).name);


    expect(entry.json).toEqual(json(file));
  });

  it('builds a registration payload with each command exactly once', () => {

    const payload = manifest.map((m) => m.json);
    expect(payload).toHaveLength(COMMAND_FILES.length);

    const names = payload.map((p) => p.name);
    expect(new Set(names).size).toBe(payload.length);
    expect(names.sort()).toEqual(COMMAND_FILES.map((f) => json(f).name).sort());
  });

  it('is exactly the shape regenerated from the modules (name-keyed, no extras)', () => {





    const generated = COMMAND_FILES.map((file) => ({
      name: json(file).name,
      file: `src/commands/${file}`,
      json: json(file),
    }));

    const byName = (a, b) => a.name.localeCompare(b.name);
    expect([...manifest].sort(byName)).toEqual([...generated].sort(byName));

    const manifestNames = manifest.map((m) => m.name);
    expect(new Set(manifestNames).size, 'manifest contains duplicate names').toBe(manifestNames.length);
    expect(manifestNames.sort()).toEqual(COMMAND_FILES.map((f) => json(f).name).sort());
  });

  it('keeps the eager fallback list in register-commands.js equal to the directory', () => {



    const src = fs.readFileSync(path.join(HERE, '..', 'register-commands.js'), 'utf8');
    const block = src.match(/const names = \[([\s\S]*?)\];/);
    expect(block, 'could not find the eager fallback name list').toBeTruthy();

    const fallback = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(new Set(fallback).size, 'fallback list contains duplicate names').toBe(fallback.length);
    expect(fallback.sort()).toEqual([...COMMAND_NAMES].sort());
    for (const name of fallback) {
      expect(fs.existsSync(path.join(HERE, `${name}.js`)), `fallback lists ${name}.js which does not exist`).toBe(true);
    }
  });

  it('keeps the manifest generator module list equal to the directory', () => {


    const script = fs.readFileSync(path.join(HERE, '..', '..', 'scripts', 'build-command-manifest.mjs'), 'utf8');
    const block = script.match(/const COMMAND_FILES = \[([\s\S]*?)\];/);
    expect(block, 'could not find COMMAND_FILES in build-command-manifest.mjs').toBeTruthy();

    const generated = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(new Set(generated).size).toBe(generated.length);
    expect(generated.sort()).toEqual([...COMMAND_NAMES].sort());
  });

  it('register-commands.js still reads the manifest instead of importing command modules', () => {
    const src = fs.readFileSync(path.join(HERE, '..', 'register-commands.js'), 'utf8');
    expect(src).toContain("readFileSync(path.join(__dirname, 'commands', 'manifest.json')");
    expect(src).toContain('.map((m) => m.json)');


    expect(src).toContain('manifest.json unavailable, falling back to eager imports');
  });
});
