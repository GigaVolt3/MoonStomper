import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_editor_helpers.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_renderer.dart';
import 'package:moonstomper_app/models/wiki_block_model.dart';

// Mockup 04-wiki.html lists these 16 block types; the editor palette must be
// able to author each one and the renderer must paint it.
const Set<String> kMockupBlockTypes = <String>{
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
};

void main() {
  group('W4 wiki block parity', () {
    test('every editor palette type has a renderer case', () {
      final Set<String> palette =
          kWikiEditorBlockTypes.map((entry) => entry.type).toSet();
      final Set<String> unknown = palette.difference(kWikiRendererBlockTypes);
      expect(unknown, isEmpty,
          reason: 'Palette types without a render path: $unknown');
    });

    test('the mockup types are authorable and renderable', () {
      final Set<String> palette =
          kWikiEditorBlockTypes.map((entry) => entry.type).toSet();
      expect(kMockupBlockTypes.difference(palette), isEmpty);
      expect(kMockupBlockTypes.difference(kWikiRendererBlockTypes), isEmpty);
    });

    test('palette defaults create the same block type', () {
      for (final WikiEditorBlockType entry in kWikiEditorBlockTypes) {
        final WikiBlockModel block = wikiCreateEditorBlock(entry.type);
        expect(block.type, entry.type, reason: entry.label);
      }
    });

    test('renderer aliases are accepted but not palette duplicates', () {
      final Set<String> palette =
          kWikiEditorBlockTypes.map((entry) => entry.type).toSet();
      for (final String alias in kWikiRendererBlockAliases) {
        expect(palette.contains(alias), isFalse);
        expect(kWikiRendererBlockTypes.contains(alias), isFalse);
      }
    });
  });
}
