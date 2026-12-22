import 'dart:io';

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

  group('W9 wiki parity gate (cross-platform)', () {
    Set<String> webRegistryTypes() {
      final Set<String> types = <String>{};
      final Directory dir =
          Directory('../src/dashboard/public/wiki/blocks');
      expect(dir.existsSync(), isTrue,
          reason: 'web wiki blocks directory is required for parity');
      for (final FileSystemEntity entity in dir.listSync()) {
        if (entity is! File || !entity.path.endsWith('.js')) continue;
        final String source = entity.readAsStringSync();
        for (final RegExpMatch match
            in RegExp(r"registry\.register\('([^']+)'").allMatches(source)) {
          types.add(match.group(1)!);
        }
      }
      return types;
    }

    test('every Flutter palette type exists in the web registry', () {
      final Set<String> web = webRegistryTypes();
      final Set<String> missing = kWikiEditorBlockTypes
          .map((entry) => entry.type)
          .where((String type) => !web.contains(type))
          .toSet();
      expect(missing, isEmpty,
          reason: 'Flutter-only block types: $missing');
    });

    test('the 16 mockup block types exist on both platforms', () {
      final Set<String> web = webRegistryTypes();
      expect(web.containsAll(kMockupBlockTypes), isTrue,
          reason: 'Web is missing: '
              '${kMockupBlockTypes.difference(web)}');
      expect(kWikiRendererBlockTypes.containsAll(kMockupBlockTypes), isTrue,
          reason: 'Flutter renderer is missing: '
              '${kMockupBlockTypes.difference(kWikiRendererBlockTypes)}');
    });

    test('every mockup wiki state stays wired', () {
      final String screen =
          File('lib/features/wiki/wiki_screen.dart').readAsStringSync();
      final String detail =
          File('lib/features/wiki/wiki_article_detail.dart').readAsStringSync();

      // hub, loading, empty, error, offline, edit and suggest
      expect(screen, contains('SkeletonLoader'));
      expect(screen, contains('EmptyState'));
      expect(screen, contains('Retry'));
      expect(screen, contains('Saved copy'));
      expect(screen, contains('WikiBlockEditorDialog'));
      expect(screen, contains('_suggestEdit'));
      // article view, history and publish/submit entry points
      expect(detail, contains('WikiHistoryDialog'));
      expect(detail, contains('Suggest an edit'));
      expect(detail, contains('Publish'));
    });
  });
}
