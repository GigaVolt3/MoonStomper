import '../../models/wiki_block_model.dart';

// Pure helpers for the block editor UI.
//
// PRJ-87 slice 7: moved verbatim from wiki_block_editor_dialog.dart.

/// One-line preview for a block in the canvas list.
String blockPreviewText(WikiBlockModel block) {
  final Map<String, dynamic> d = block.data;
  switch (block.type) {
    case 'heading':
      return 'H${d['level'] ?? 2}: ${d['text'] ?? ''}';
    case 'text':
    case 'paragraph':
      return d['content']?.toString() ?? d['text']?.toString() ?? '';
    case 'callout':
    case 'warning':
      return '[${d['title'] ?? 'Note'}] ${d['content'] ?? d['text'] ?? ''}';
    case 'quote':
      return '\u201C${d['text'] ?? ''}\u201D';
    case 'image':
      return d['caption']?.toString() ??
          d['src']?.toString() ??
          'Image Asset';
    case 'code_block':
      return '(${d['language'] ?? 'code'}) ${d['code'] ?? ''}';
    case 'checklist':
      final List? items = d['items'] as List?;
      return '${items?.length ?? 0} checklist items';
    case 'table':
      final List? headers = d['headers'] as List?;
      return 'Table (${headers?.join(', ') ?? ''})';
    case 'stat_card':
      return '${d['label'] ?? 'Stat'}: ${d['value'] ?? '0'}';
    case 'skill_card':
      return 'Skill: ${d['name'] ?? ''}';
    case 'build_card':
      return 'Build: ${d['name'] ?? ''} (${d['role'] ?? ''})';
    default:
      return d.toString();
  }
}
