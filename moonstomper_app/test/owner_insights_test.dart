import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/owner/owner_parsers.dart';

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
  });
}
