import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_diff.dart';

Map<String, dynamic> block(String id, String type, Map<String, dynamic> data) =>
    <String, dynamic>{'id': id, 'type': type, 'data': data};

void main() {
  group('wiki block diff', () {
    test('classifies added, removed, changed and unchanged blocks', () {
      final List<dynamic> before = <dynamic>[
        block('keep', 'text', <String, dynamic>{'content': 'same'}),
        block('edit', 'text', <String, dynamic>{'content': 'old'}),
        block('drop', 'text', <String, dynamic>{'content': 'gone'}),
      ];
      final List<dynamic> after = <dynamic>[
        block('keep', 'text', <String, dynamic>{'content': 'same'}),
        block('edit', 'text', <String, dynamic>{'content': 'new'}),
        block('add', 'text', <String, dynamic>{'content': 'fresh'}),
      ];

      final List<WikiBlockDiffEntry> entries = diffWikiBlocks(before, after);
      expect(entries.map((WikiBlockDiffEntry e) => e.status).toList(),
          <String>['unchanged', 'changed', 'added', 'removed']);
      expect(entries[1].changedKeys, <String>['content']);
      expect(entries[2].label, 'fresh');
      expect(summarizeBlockDiff(entries), <String, int>{
        'added': 1,
        'removed': 1,
        'changed': 1,
        'unchanged': 1,
      });
    });

    test('falls back to position when ids are missing', () {
      final List<WikiBlockDiffEntry> entries = diffWikiBlocks(
        <dynamic>[
          <String, dynamic>{
            'type': 'heading',
            'data': <String, dynamic>{'text': 'One'},
          },
        ],
        <dynamic>[
          <String, dynamic>{
            'type': 'heading',
            'data': <String, dynamic>{'text': 'Two'},
          },
        ],
      );
      expect(entries, hasLength(1));
      expect(entries.first.status, 'changed');
    });
  });
}
