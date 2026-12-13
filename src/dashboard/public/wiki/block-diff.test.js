import { describe, it, expect } from 'vitest';
import {
  diffWikiBlocks,
  hasBlockSnapshot,
  parseVersionBlocks,
  summarizeBlockDiff,
} from './block-diff.js';

const text = (id, content) => ({ id, type: 'text', data: { content } });

describe('W5 wiki block diff', () => {
  it('parses array and JSON string snapshots, rejects legacy/null', () => {
    expect(hasBlockSnapshot([text('a', 'x')])).toBe(true);
    expect(hasBlockSnapshot(JSON.stringify([text('a', 'x')]))).toBe(true);
    expect(hasBlockSnapshot('plain markdown')).toBe(false);
    expect(hasBlockSnapshot(null)).toBe(false);
    expect(parseVersionBlocks('not json')).toBeNull();
  });

  it('classifies added, removed, changed and unchanged blocks by id', () => {
    const before = [text('keep', 'same'), text('edit', 'old'), text('drop', 'gone')];
    const after = [text('keep', 'same'), text('edit', 'new'), text('add', 'fresh')];
    const entries = diffWikiBlocks(before, after);

    expect(entries.map((e) => e.status)).toEqual(['unchanged', 'changed', 'added', 'removed']);
    expect(entries[1].changedKeys).toEqual(['content']);
    expect(entries[2].label).toBe('fresh');
    expect(summarizeBlockDiff(entries)).toEqual({ added: 1, removed: 1, changed: 1, unchanged: 1 });
  });

  it('falls back to position for legacy blocks without ids', () => {
    const before = [{ type: 'heading', data: { text: 'One' } }];
    const after = [{ type: 'heading', data: { text: 'Two' } }];
    const entries = diffWikiBlocks(JSON.stringify(before), JSON.stringify(after));
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('changed');
  });

  it('marks a type change as changed even when data matches', () => {
    const before = [{ id: 'x', type: 'text', data: { content: '' } }];
    const after = [{ id: 'x', type: 'callout', data: { content: '' } }];
    const entries = diffWikiBlocks(before, after);
    expect(entries[0].status).toBe('changed');
    expect(entries[0].changedKeys).toContain('type');
  });
});
