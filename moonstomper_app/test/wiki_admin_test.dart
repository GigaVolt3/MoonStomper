import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/wiki/wiki_admin_parsers.dart';

void main() {
  group('Wiki admin parity', () {
    test('moderation, AI and reorder endpoints match web routes', () {
      expect(ApiEndpoints.wikiChanges, '/api/wiki/changes');
      expect(
        ApiEndpoints.wikiChangeApprove('c1'),
        '/api/wiki/changes/c1/approve',
      );
      expect(
        ApiEndpoints.wikiChangeReject('c1'),
        '/api/wiki/changes/c1/reject',
      );
      expect(ApiEndpoints.wikiAiStats, '/api/wiki/ai/stats');
      expect(ApiEndpoints.wikiAiProposals, '/api/wiki/ai/proposals');
      expect(
        ApiEndpoints.wikiAiApprove('p1'),
        '/api/wiki/ai/proposals/p1/approve',
      );
      expect(ApiEndpoints.wikiAiReindex, '/api/wiki/ai/reindex');
      expect(
        ApiEndpoints.wikiCategoriesBulkReorder,
        '/api/wiki/categories/bulk/reorder',
      );
      expect(
        ApiEndpoints.wikiPagesBulkReorder,
        '/api/wiki/pages/bulk/reorder',
      );
      expect(ApiEndpoints.wikiVersionDetail('7'), '/api/wiki/versions/7');
    });

    test('parses stats, rows and confidence defensively', () {
      final dynamic stats = <String, dynamic>{
        'totalPages': 12,
        'pendingEdits': '3',
      };
      expect(WikiAdminParsers.stat(stats, 'totalPages'), 12);
      expect(WikiAdminParsers.stat(stats, 'pendingEdits'), 3);
      expect(WikiAdminParsers.stat(stats, 'missing'), 0);

      final List<Map<String, dynamic>> rows = WikiAdminParsers.rows(
        <String, dynamic>{
          'proposals': <dynamic>[
            <String, dynamic>{
              'id': 'p1',
              'guide_title': 'Combat',
              'ai_confidence': 0.8,
            },
          ],
        },
        key: 'proposals',
      );
      expect(rows.single['id'], 'p1');
      expect(WikiAdminParsers.text(rows.single, 'guide_title'), 'Combat');
      expect(WikiAdminParsers.confidence(rows.single), closeTo(0.8, 0.001));
      expect(WikiAdminParsers.confidence(null), closeTo(0.9, 0.001));
      expect(WikiAdminParsers.rows('html'), isEmpty);
    });
  });
}
