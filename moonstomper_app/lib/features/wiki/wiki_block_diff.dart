// W5: per-block diff shared by the revision history dialog. Blocks are raw
// JSON maps from guide_versions.snapshot_blocks; a missing id falls back to
// positional matching, mirroring the web block-diff helper.

class WikiBlockDiffEntry {
  final String status; // added | removed | changed | unchanged
  final String type;
  final String label;
  final List<String> changedKeys;

  const WikiBlockDiffEntry({
    required this.status,
    required this.type,
    required this.label,
    this.changedKeys = const <String>[],
  });
}

String _keyOf(dynamic block, int index) {
  if (block is Map) {
    final String id = block['id']?.toString() ?? '';
    if (id.isNotEmpty) return 'id:$id';
  }
  return 'index:$index';
}

String _labelOf(dynamic block) {
  if (block is! Map) return 'block';
  final dynamic data = block['data'];
  final Map<dynamic, dynamic> map = data is Map ? data : block;
  for (final String key in <String>[
    'name',
    'text',
    'title',
    'label',
    'caption',
    'content'
  ]) {
    final String value =
        (map[key] ?? '').toString().replaceAll(RegExp(r'\s+'), ' ').trim();
    if (value.isNotEmpty) {
      return value.length > 72 ? '${value.substring(0, 69)}...' : value;
    }
  }
  return block['type']?.toString() ?? 'block';
}

List<String> _changedKeys(dynamic before, dynamic after) {
  final Map<dynamic, dynamic> a = (before is Map && before['data'] is Map)
      ? before['data'] as Map
      : <dynamic, dynamic>{};
  final Map<dynamic, dynamic> b = (after is Map && after['data'] is Map)
      ? after['data'] as Map
      : <dynamic, dynamic>{};
  final Set<dynamic> keys = <dynamic>{...a.keys, ...b.keys};
  final List<String> out = <String>[];
  for (final dynamic key in keys) {
    if (a[key].toString() != b[key].toString()) out.add(key.toString());
  }
  out.sort();
  return out;
}

List<WikiBlockDiffEntry> diffWikiBlocks(
    List<dynamic> before, List<dynamic> after) {
  final Map<String, dynamic> oldMap = <String, dynamic>{};
  for (int i = 0; i < before.length; i++) {
    oldMap[_keyOf(before[i], i)] = before[i];
  }

  final List<WikiBlockDiffEntry> entries = <WikiBlockDiffEntry>[];
  final Set<String> seen = <String>{};
  for (int i = 0; i < after.length; i++) {
    final dynamic block = after[i];
    final String key = _keyOf(block, i);
    seen.add(key);
    final dynamic previous = oldMap[key];
    final String type =
        (block is Map ? block['type']?.toString() : null) ?? 'block';
    if (previous == null) {
      entries.add(WikiBlockDiffEntry(
          status: 'added', type: type, label: _labelOf(block)));
      continue;
    }
    final List<String> keys = _changedKeys(previous, block);
    final bool typeChanged =
        (previous is Map ? previous['type']?.toString() : null) != type;
    entries.add(WikiBlockDiffEntry(
      status: (keys.isNotEmpty || typeChanged) ? 'changed' : 'unchanged',
      type: type,
      label: _labelOf(block),
      changedKeys: typeChanged ? <String>['type', ...keys] : keys,
    ));
  }

  for (int i = 0; i < before.length; i++) {
    final dynamic block = before[i];
    final String key = _keyOf(block, i);
    if (seen.contains(key)) continue;
    entries.add(WikiBlockDiffEntry(
      status: 'removed',
      type: (block is Map ? block['type']?.toString() : null) ?? 'block',
      label: _labelOf(block),
    ));
  }

  return entries;
}

Map<String, int> summarizeBlockDiff(List<WikiBlockDiffEntry> entries) {
  final Map<String, int> summary = <String, int>{
    'added': 0,
    'removed': 0,
    'changed': 0,
    'unchanged': 0,
  };
  for (final WikiBlockDiffEntry entry in entries) {
    summary[entry.status] = (summary[entry.status] ?? 0) + 1;
  }
  return summary;
}
