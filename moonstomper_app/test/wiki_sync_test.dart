import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/wiki/wiki_sync_parser.dart';

void main() {
  group('Incremental wiki sync', () {
    test('cursor endpoint is used instead of full page download', () {
      expect(ApiEndpoints.wikiSync(0), '/api/wiki/sync?since=0');
      expect(ApiEndpoints.wikiSync(1700), '/api/wiki/sync?since=1700');
    });

    test('parses sync response and server cursor', () {
      final dynamic response = <String, dynamic>{
        'pages': <dynamic>[
          <String, dynamic>{'slug': 'a', 'title': 'A'},
        ],
        'server_time': 1700000000000,
        'count': 1,
      };
      expect(WikiSyncParser.pages(response).single['slug'], 'a');
      expect(WikiSyncParser.serverTime(response), 1700000000000);
      expect(WikiSyncParser.pages('html'), isEmpty);
    });

    test('guides that were deleted or hidden leave the saved list', () {
      final List<Map<String, dynamic>> cached = <Map<String, dynamic>>[
        <String, dynamic>{'slug': 'kept'},
        <String, dynamic>{'slug': 'deleted'},
      ];
      List<String> slugsAfter(dynamic response) => WikiSyncParser.merge(
            cached,
            WikiSyncParser.pages(response),
            fullRefresh: false,
            listed: WikiSyncParser.listedSlugs(response),
          ).map((Map<String, dynamic> p) => p['slug'].toString()).toList();

      expect(
        slugsAfter(<String, dynamic>{
          'pages': <dynamic>[],
          'slugs': <dynamic>['kept'],
        }),
        <String>['kept'],
      );
      // An older server does not send the list: nothing is dropped.
      expect(
        slugsAfter(<String, dynamic>{'pages': <dynamic>[]}),
        <String>['kept', 'deleted'],
      );
    });

    test('full refresh replaces cache while deltas merge by slug', () {
      final List<Map<String, dynamic>> cached = <Map<String, dynamic>>[
        <String, dynamic>{'slug': 'a', 'title': 'Old A'},
        <String, dynamic>{'slug': 'b', 'title': 'B'},
      ];
      final List<Map<String, dynamic>> delta = <Map<String, dynamic>>[
        <String, dynamic>{'slug': 'a', 'title': 'New A'},
      ];

      final List<Map<String, dynamic>> merged = WikiSyncParser.merge(
        cached,
        delta,
        fullRefresh: false,
      );
      expect(merged, hasLength(2));
      expect(
        merged.firstWhere((Map<String, dynamic> p) => p['slug'] == 'a')['title'],
        'New A',
      );

      final List<Map<String, dynamic>> full = WikiSyncParser.merge(
        cached,
        delta,
        fullRefresh: true,
      );
      expect(full, hasLength(1));
      expect(full.single['title'], 'New A');
    });
  });
}
