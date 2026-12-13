import { beforeAll, describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// W9: parity regression gate. The web registry, the Flutter renderer cases and
// the Flutter editor palette are read from their real sources. A block can no
// longer exist on one platform only, and the mockup states must stay wired.

const here = path.dirname(fileURLToPath(import.meta.url));
const blocksDir = path.join(here, 'blocks');
const flutterWikiDir = path.resolve(here, '../../../../moonstomper_app/lib/features/wiki');

const kMockupBlockTypes = [
  'heading',
  'text',
  'image',
  'table',
  'tabs',
  'accordion',
  'checklist',
  'spoiler',
  'pros_cons',
  'skill_card',
  'gear_card',
  'build_card',
  'patch_note',
  'button',
  'video',
  'code_block',
];

const kLegacyAliases = {
  paragraph: 'text',
  bullet_list: 'text',
};

function readFlutter(name) {
  return fs.readFileSync(path.join(flutterWikiDir, name), 'utf8');
}

function quotedBlock(source, blockName) {
  const match = new RegExp(blockName + ' = <String>\\{([\\s\\S]*?)\\};').exec(source);
  if (!match) throw new Error(blockName + ' not found');
  return Array.from(match[1].matchAll(/'([^']+)'/g)).map((hit) => hit[1]);
}

function flutterPalette() {
  const source = readFlutter('wiki_block_editor_helpers.dart');
  return Array.from(source.matchAll(/WikiEditorBlockType\(\s*'([^']+)'/g)).map((hit) => hit[1]);
}

function webSource(name) {
  return fs.readFileSync(path.join(here, name), 'utf8');
}

let webTypes;

beforeAll(async () => {
  const noop = () => {};
  globalThis.document = {
    addEventListener: noop,
    removeEventListener: noop,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => ({
      style: {},
      dataset: {},
      classList: { add: noop, remove: noop, toggle: noop },
      setAttribute: noop,
      appendChild: noop,
      remove: noop,
    }),
    head: { appendChild: noop },
    body: { appendChild: noop },
  };
  globalThis.window = { addEventListener: noop, innerWidth: 1024, getComputedStyle: () => ({ position: 'static' }) };
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async () => {} } },
    configurable: true,
  });

  const blockFiles = fs.readdirSync(blocksDir).filter((file) =>
    file.endsWith('.js') &&
    !file.endsWith('.test.js') &&
    file !== 'registry.js' &&
    file !== 'schema.js' &&
    file !== 'schema-definitions.js'
  );
  for (const file of blockFiles) await import('./blocks/' + file);
  const { registry } = await import('./blocks/registry.js');
  webTypes = new Set(registry.types());
});

describe('W9 wiki block parity gate', () => {
  it('the Flutter palette and renderer list the same canonical types', () => {
    const palette = new Set(flutterPalette());
    const renderer = new Set(quotedBlock(readFlutter('wiki_block_renderer.dart'), 'kWikiRendererBlockTypes'));
    expect(Array.from(palette).sort()).toEqual(Array.from(renderer).sort());
  });

  it('every Flutter palette type exists in the web registry', () => {
    const missing = flutterPalette().filter((type) => !webTypes.has(type));
    expect(missing).toEqual([]);
  });

  it('the 16 mockup block types exist on both platforms', () => {
    const renderer = new Set(quotedBlock(readFlutter('wiki_block_renderer.dart'), 'kWikiRendererBlockTypes'));
    expect(kMockupBlockTypes.filter((type) => !webTypes.has(type))).toEqual([]);
    expect(kMockupBlockTypes.filter((type) => !renderer.has(type))).toEqual([]);
  });

  it('legacy block aliases resolve explicitly and stay out of the palettes', () => {
    const palette = new Set(flutterPalette());
    const renderer = new Set(quotedBlock(readFlutter('wiki_block_renderer.dart'), 'kWikiRendererBlockTypes'));
    const aliases = quotedBlock(readFlutter('wiki_block_renderer.dart'), 'kWikiRendererBlockAliases');
    for (const alias of aliases) {
      expect(palette.has(alias)).toBe(false);
      expect(renderer.has(alias)).toBe(false);
      const target = kLegacyAliases[alias];
      expect(target, 'missing explicit alias target for ' + alias).toBeTruthy();
      expect(webTypes.has(target)).toBe(true);
      expect(renderer.has(target)).toBe(true);
    }
  });
});

describe('W9 mockup state coverage', () => {
  it('hub, empty, article, edit, history, suggest, loading, error and offline stay reachable', () => {
    const hub = webSource('hub.js');
    const loader = webSource('page-loader.js');
    const index = webSource('index.js');
    const save = webSource('save.js');
    const history = webSource('history.js');
    const comments = webSource('comments.js');
    const offline = webSource('offline-cache.js');

    expect(hub).toContain('wikiRenderHub');
    expect(hub).toContain('No pages yet.');
    expect(loader).toContain('wikiLoadPageContent');
    expect(loader).toContain('empty-state');
    expect(index).toContain('wiki-loading');
    expect(index).toContain('wikiOfflineErrorHtml');
    expect(save).toContain('Publish changes');
    expect(save).toContain('Submit for review');
    expect(history).toContain('wikiShowHistory');
    expect(comments).toContain('wikiOpenSuggestEdit');
    expect(offline).toContain('wiki-offline-banner');
    expect(offline).toContain('You are reading a saved copy.');
  });
});
