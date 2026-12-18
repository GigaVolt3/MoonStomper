import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/notifications/date_sort.dart';
import 'package:moonstomper_app/features/owner/owner_tools_parsers.dart';
import 'package:moonstomper_app/features/wiki/wiki_screen_logic.dart';
import 'package:moonstomper_app/models/wiki_model.dart';

void main() {
  group('date sort helper', () {
    test('normalises milliseconds, seconds and ISO strings', () {
      const int ms = 1700000000000;
      expect(parseListDateMs(ms), ms);
      expect(parseListDateMs(1700000000), ms);
      expect(parseListDateMs('1700000000'), ms);
      expect(parseListDateMs('2023-11-14T22:13:20.000Z'), ms);
      expect(
        parseListDateMs(DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true)),
        ms,
      );
      expect(parseListDateMs('not a date'), isNull);
      expect(parseListDateMs(null), isNull);
    });

    test('newest first sorts descending with nulls last and id tie-break', () {
      final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[
        <String, dynamic>{'id': 'b', 'created_at': '2026-12-10T00:00:00Z'},
        <String, dynamic>{'id': 'no-date'},
        <String, dynamic>{'id': 'a', 'created_at': 1796860800},
        <String, dynamic>{'id': 'c', 'created_at': 1796947200000},
      ];
      final List<Map<String, dynamic>> sorted = sortMapRowsByDateDesc(
        rows,
        keys: const <String>['created_at'],
      );
      // c = Dec 11, then a/b both Dec 10 (seconds + ISO) broken by id.
      expect(sorted.map((Map<String, dynamic> r) => r['id']),
          <String>['c', 'a', 'b', 'no-date']);
    });

    test('soonest first sorts ascending with nulls last', () {
      final List<Map<String, dynamic>> rows = <Map<String, dynamic>>[
        <String, dynamic>{'id': 'late', 'next_run_at': 1797033600000},
        <String, dynamic>{'id': 'none'},
        <String, dynamic>{'id': 'soon', 'next_run_at': 1796860800},
      ];
      final List<Map<String, dynamic>> sorted = sortMapRowsByDateAsc(
        rows,
        keys: const <String>['next_run_at'],
      );
      expect(sorted.map((Map<String, dynamic> r) => r['id']),
          <String>['soon', 'late', 'none']);
    });

    test('generic sort accepts typed values', () {
      final List<_Dated> sorted = sortByDateDesc<_Dated>(
        <_Dated>[
          _Dated('old', DateTime(2026, 1, 1)),
          _Dated('new', DateTime(2026, 2, 1)),
          _Dated('none', null),
        ],
        date: (_Dated item) => item.at,
        id: (_Dated item) => item.id,
      );
      expect(sorted.map((_Dated item) => item.id),
          <String>['new', 'old', 'none']);
    });
  });

  group('wiki article list', () {
    test('sorts articles by updatedAt newest first', () {
      final List<WikiPageModel> pages = <WikiPageModel>[
        WikiPageModel(
          id: 'p1',
          slug: 'old',
          title: 'Old',
          category: 'Guides',
          updatedAt: DateTime.utc(2026, 1, 1),
        ),
        WikiPageModel(
          id: 'p2',
          slug: 'new',
          title: 'New',
          category: 'Guides',
          updatedAt: DateTime.utc(2026, 2, 1),
        ),
        WikiPageModel(
          id: 'p3',
          slug: 'mid',
          title: 'Mid',
          category: 'Guides',
          updatedAt: DateTime.utc(2026, 1, 15),
        ),
      ];
      final List<WikiPageModel> filtered = filterWikiPages(
        pages: pages,
        remoteSearchResults: const <WikiPageModel>[],
        selectedCategory: null,
        query: '',
      );
      expect(filtered.map((WikiPageModel p) => p.slug),
          <String>['new', 'mid', 'old']);
    });
  });

  group('owner node logs', () {
    test('renders newest log first even when payload is unsorted', () {
      final List<String> lines = OwnerToolsParsers.logLines(<String, dynamic>{
        'logs': <dynamic>[
          <String, dynamic>{
            'id': '1',
            'timestamp': '2026-11-26T10:00:00.000Z',
            'message': 'old',
          },
          <String, dynamic>{
            'id': '3',
            'timestamp': '2026-11-26T12:34:56.000Z',
            'message': 'new',
          },
          <String, dynamic>{
            'id': '2',
            'timestamp': '2026-11-26T11:00:00.000Z',
            'message': 'mid',
          },
        ],
      });
      expect(lines, <String>[
        '12:34:56 new',
        '11:00:00 mid',
        '10:00:00 old',
      ]);
    });
  });
}

class _Dated {
  const _Dated(this.id, this.at);

  final String id;
  final DateTime? at;
}
