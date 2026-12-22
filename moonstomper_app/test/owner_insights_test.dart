import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/owner/owner_parsers.dart';
import 'package:moonstomper_app/features/owner/owner_tab_widgets.dart';

void main() {
  group('Owner console parity', () {
    test('insight and bulk-delete routes match web contracts', () {
      expect(ApiEndpoints.botStatus, '/api/bot/status');
      expect(ApiEndpoints.botAnalytics, '/api/bot/analytics');
      expect(ApiEndpoints.systemStats, '/api/system/stats');
      expect(ApiEndpoints.systemSyncStatus, '/api/system/sync-status');
      expect(
        ApiEndpoints.bumpCacheVersion,
        '/api/system/bump-cache-version',
      );
      expect(ApiEndpoints.ownerKeys, '/api/owner/keys');
      expect(ApiEndpoints.ownerKeyRevoke('k1'), '/api/owner/keys/k1/revoke');
      expect(ApiEndpoints.ownerKeyRestore('k1'), '/api/owner/keys/k1/restore');
      expect(
        ApiEndpoints.ownerStorageBulkDelete,
        '/api/owner/storage/bulk-delete',
      );
    });

    test('parses owner maps and key rows defensively', () {
      expect(OwnerParsers.map(<String, dynamic>{'ok': true})['ok'], true);
      expect(OwnerParsers.map('html'), isEmpty);

      final List<Map<String, dynamic>> keys = OwnerParsers.rows(
        <String, dynamic>{
          'keys': <dynamic>[
            <String, dynamic>{
              'key_id': 'k1',
              'provider': 'groq',
              'status': 'ACTIVE',
            },
          ],
        },
        key: 'keys',
      );
      expect(keys.single['key_id'], 'k1');
      expect(OwnerParsers.text(keys.single, 'status'), 'ACTIVE');
      expect(OwnerParsers.text(keys.single, 'missing'), '—');
      expect(OwnerParsers.rows(null), isEmpty);
    });

    test('metric labels split camelCase without a literal dollar pattern', () {
      expect(ownerMetricLabel('botStatus'), 'bot Status');
      expect(ownerMetricLabel('uptimeSec'), 'uptime Sec');
      expect(ownerMetricLabel('version'), 'version');
      expect(ownerMetricLabel('botStatus'), isNot(contains(r'$1')));
    });

    test('version map formats as readable text', () {
      expect(
        formatVersionLabel(<String, dynamic>{
          'short': 'abc1234',
          'hash': 'abc1234ffff',
          'date': '2026-01-02',
          'branch': 'main',
        }),
        'abc1234 · 2026-01-02 · main',
      );
      expect(formatVersionLabel('v2.1'), 'v2.1');
      expect(formatVersionLabel(null), 'No data yet');
      expect(formatVersionLabel(<String, dynamic>{}), 'No data yet');
      expect(
        formatVersionLabel(<String, dynamic>{
          'hash': 'deadbeefcafe',
          'date': null,
          'branch': 'unavailable',
        }),
        'deadbee',
      );
    });
  });
}
