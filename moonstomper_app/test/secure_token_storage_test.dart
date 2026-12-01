import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';

class _MemorySecureBackend implements SecureTokenBackend {
  final Map<String, String> values = <String, String>{};

  @override
  Future<Map<String, String>> readAll() async =>
      Map<String, String>.from(values);

  @override
  Future<void> write(String key, String value) async {
    values[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    values.remove(key);
  }
}

String _legacyEncode(String token) => base64Encode(utf8.encode(token));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('LocalStorage secure token storage', () {
    late LocalStorage storage;
    late _MemorySecureBackend backend;

    setUp(() async {
      storage = LocalStorage.instance;
      await storage.init();
      backend = _MemorySecureBackend();
      storage.useSecureTokenBackendForTesting(backend);
    });

    test('migrates a legacy base64 token and deletes the plaintext copy',
        () async {
      await storage.setString('sec_legacy_key', _legacyEncode('token-123'));
      expect(storage.getString('sec_legacy_key'), isNotNull);

      await storage.migrateLegacySecureTokens();

      expect(backend.values['legacy_key'], 'token-123');
      expect(storage.getString('sec_legacy_key'), isNull);
      expect(storage.getSecureToken('legacy_key'), 'token-123');
    });

    test('migration is idempotent and keeps values already in secure storage',
        () async {
      backend.values['legacy_key'] = 'token-abc';
      await storage.setString('sec_legacy_key', _legacyEncode('token-abc'));

      await storage.migrateLegacySecureTokens();
      await storage.migrateLegacySecureTokens();

      expect(backend.values['legacy_key'], 'token-abc');
      expect(storage.getString('sec_legacy_key'), isNull);
    });

    test(
        'getSecureToken reads a legacy value on first read and schedules the '
        'migration', () async {
      await storage.setString('sec_auth_token', _legacyEncode('old-token'));

      expect(storage.getSecureToken('auth_token'), 'old-token');
      await Future<void>.delayed(Duration.zero);
      await storage.migrateLegacySecureTokens();

      expect(storage.getString('sec_auth_token'), isNull);
      expect(backend.values['auth_token'], 'old-token');
    });

    test('saveSecureToken writes to secure storage and never to the JSON file',
        () async {
      await storage.setString('sec_auth_token', _legacyEncode('old-token'));

      await storage.saveSecureToken('auth_token', 'new-token');

      expect(backend.values['auth_token'], 'new-token');
      expect(storage.getString('sec_auth_token'), isNull);
      expect(storage.getSecureToken('auth_token'), 'new-token');
    });

    test('removeSecureToken deletes the memory and secure copies', () async {
      await storage.saveSecureToken('auth_token', 'new-token');
      await storage.removeSecureToken('auth_token');

      expect(storage.getSecureToken('auth_token'), isNull);
      expect(backend.values.containsKey('auth_token'), isFalse);
    });

    test('legacy remove("sec_<key>") still deletes the secure value', () async {
      await storage.saveSecureToken('test_key', 'value');

      await storage.remove('sec_test_key');

      expect(storage.getSecureToken('test_key'), isNull);
      expect(backend.values.containsKey('test_key'), isFalse);
    });
  });
}
