// W5: per-block diff for wiki versions. Historical pages and old edits may
// only carry a text snapshot; callers fall back to Diff.diffLines then
// (hasBlockSnapshot returns false), so nothing regresses.

export function parseVersionBlocks(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasBlockSnapshot(raw) {
  const blocks = parseVersionBlocks(raw);
  return Array.isArray(blocks) && blocks.length > 0;
}

function blockKey(block, index) {
  const id = block && block.id != null ? String(block.id) : '';
  return id ? 'id:' + id : 'index:' + index;
}

function blockLabel(block) {
  const data = (block && block.data) || {};
  const candidates = [data.name, data.text, data.title, data.label, data.caption, data.content];
  for (const value of candidates) {
    const text = value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
    if (text) return text.length > 72 ? text.slice(0, 69) + '...' : text;
  }
  return (block && block.type) ? String(block.type) : 'block';
}

function changedKeys(before, after) {
  const a = (before && before.data) || {};
  const b = (after && after.data) || {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out = [];
  keys.forEach((key) => {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) out.push(key);
  });
  return out.sort();
}

// Returns one entry per block in the newer version, in order, then removed
// blocks from the older version: {status, type, id, label, changedKeys}.
export function diffWikiBlocks(oldRaw, newRaw) {
  const oldBlocks = parseVersionBlocks(oldRaw) || [];
  const newBlocks = parseVersionBlocks(newRaw) || [];
  const oldMap = new Map();
  oldBlocks.forEach((block, index) => oldMap.set(blockKey(block, index), block));

  const entries = [];
  const seen = new Set();
  newBlocks.forEach((block, index) => {
    const key = blockKey(block, index);
    seen.add(key);
    const before = oldMap.get(key);
    if (!before) {
      entries.push({ status: 'added', type: block.type, id: block.id, label: blockLabel(block), changedKeys: [] });
      return;
    }
    const keys = changedKeys(before, block);
    const typeChanged = before.type !== block.type;
    entries.push({
      status: keys.length || typeChanged ? 'changed' : 'unchanged',
      type: block.type,
      id: block.id,
      label: blockLabel(block),
      changedKeys: typeChanged ? ['type', ...keys] : keys,
    });
  });

  oldBlocks.forEach((block, index) => {
    const key = blockKey(block, index);
    if (seen.has(key)) return;
    entries.push({ status: 'removed', type: block.type, id: block.id, label: blockLabel(block), changedKeys: [] });
  });

  return entries;
}

export function summarizeBlockDiff(entries) {
  const summary = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  (entries || []).forEach((entry) => {
    if (summary[entry.status] !== undefined) summary[entry.status] += 1;
  });
  return summary;
}
