import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/cache/cache_database.dart';
import 'package:moonstomper_app/core/cache/lru_cache.dart';
import 'package:moonstomper_app/core/services/voice_call_service.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';
import 'package:moonstomper_app/main.dart' as app;
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

const Map<String, String> _json = <String, String>{
  'content-type': 'application/json',
};


const Duration _alreadyExpired = Duration(microseconds: -1);

http.Response okJson(Object body) =>
    http.Response(jsonEncode(body), 200, headers: _json);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('dropped idle connection', () {
    test('a read is sent again once', () async {
      int calls = 0;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request _) async {
          calls++;
          if (calls == 1) {
            throw http.ClientException('Connection closed before full header');
          }
          return okJson(<String, dynamic>{'ok': true});
        }),
      );
      expect(await api.get('/api/x', useCache: false),
          <String, dynamic>{'ok': true});
      expect(calls, 2);
    });

    test('a write is never repeated', () async {
      int calls = 0;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request _) async {
          calls++;
          throw http.ClientException('Connection closed before full header');
        }),
      );
      await expectLater(
          api.post('/api/x', body: <String, String>{}), throwsA(anything));
      expect(calls, 1);
    });
  });

  group('LRU conditional validators', () {
    test('an expired entry exposes no ETag', () {
      final LruCache<String, dynamic> fresh = LruCache<String, dynamic>();
      fresh.put('k', <String, dynamic>{'v': 1}, etag: '"v1"');
      expect(fresh.getEtag('k'), '"v1"');


      final LruCache<String, dynamic> expired =
          LruCache<String, dynamic>(defaultTtl: _alreadyExpired);
      expired.put('k', <String, dynamic>{'v': 1}, etag: '"v1"');

      expect(expired.getEtag('k'), isNull);
      expect(expired.get('k'), isNull);
    });
  });

  group('304 handling', () {
    test('an expired entry never sends If-None-Match', () async {
      final List<String?> validators = <String?>[];
      final ApiClient api = ApiClient.createForTest(
        cacheTtl: _alreadyExpired,
        httpClient: MockClient((http.Request request) async {
          validators.add(request.headers['If-None-Match']);
          return http.Response('{"v":1}', 200,
              headers: <String, String>{..._json, 'etag': '"v1"'});
        }),
      );
      api.setAuthToken('token');

      expect(await api.get('/api/thing'), <String, dynamic>{'v': 1});
      expect(await api.get('/api/thing'), <String, dynamic>{'v': 1});

      expect(validators, <String?>[null, null]);
    });

    test('a 304 with a cache miss is retried once without the validator',
        () async {
      int calls = 0;
      final List<String?> validators = <String?>[];
      late ApiClient api;
      api = ApiClient.createForTest(
        httpClient: MockClient((http.Request request) async {
          calls++;
          validators.add(request.headers['If-None-Match']);
          if (calls == 1) {
            return http.Response('{"v":1}', 200,
                headers: <String, String>{..._json, 'etag': '"v1"'});
          }
          if (calls == 2) {

            api.clearCacheForTesting();
            return http.Response('', 304, headers: <String, String>{'etag': '"v1"'});
          }
          return http.Response('{"v":2}', 200, headers: _json);
        }),
      );
      api.setAuthToken('token');

      expect(await api.get('/api/thing'), <String, dynamic>{'v': 1});
      expect(await api.get('/api/thing'), <String, dynamic>{'v': 2});

      expect(validators, <String?>[null, '"v1"', null]);
      expect(calls, 3);
    });
  });

  group('401 policy', () {
    test('classification: only session-verifying paths end the session', () {
      expect(ApiClient.isSessionExpiryPath('/auth/user'), isTrue);
      expect(ApiClient.isSessionExpiryPath('auth/user'), isTrue);
      expect(ApiClient.isSessionExpiryPath('/auth/device'), isFalse);
      expect(ApiClient.isSessionExpiryPath('/auth/logout'), isFalse);
      expect(ApiClient.isSessionExpiryPath('/api/beta/servers/1'), isFalse);
    });

    test('a 401 from an API resource keeps the session', () async {
      bool expired = false;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request request) async =>
            http.Response('{"error":"forbidden"}', 401, headers: _json)),
      );
      api.setAuthToken('keep-me');
      api.onSessionExpired = () => expired = true;

      await expectLater(
        api.get('/api/beta/servers/1/channels', useCache: false),
        throwsA(isA<ApiException>()),
      );

      expect(expired, isFalse);
      expect(api.authToken, 'keep-me');
    });

    test('a rejected pairing code does not end an existing session', () async {
      bool expired = false;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request request) async =>
            http.Response('{"error":"invalid code"}', 401, headers: _json)),
      );
      api.setAuthToken('valid-session');
      api.onSessionExpired = () => expired = true;

      await expectLater(
        api.get('/auth/device?code=000000000000&format=json',
            useCache: false, followRedirects: false),
        throwsA(isA<ApiException>()),
      );

      expect(expired, isFalse);
      expect(api.authToken, 'valid-session');
    });

    test('a 401 from /auth/user ends the session', () async {
      bool expired = false;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request request) async =>
            http.Response('{"error":"expired"}', 401, headers: _json)),
      );
      api.setAuthToken('stale-token');
      api.onSessionExpired = () => expired = true;

      await expectLater(
        api.get('/auth/user', useCache: false),
        throwsA(isA<ApiException>()),
      );

      expect(expired, isTrue);
      expect(api.authToken, isNull);
    });
  });

  group('per-account cache isolation', () {
    test('switching users never serves the previous account cache', () async {
      int calls = 0;
      final ApiClient api = ApiClient.createForTest(
        httpClient: MockClient((http.Request request) async {
          calls++;
          return okJson(<String, dynamic>{'who': calls == 1 ? 'a' : 'b'});
        }),
      );
      api.setAuthToken('token');

      api.setUserScope('user-a');
      expect(await api.get('/api/profile'), <String, dynamic>{'who': 'a'});

      api.setUserScope('user-b');
      expect(await api.get('/api/profile'), <String, dynamic>{'who': 'b'});
      expect(calls, 2);
    });

    test('logout drops cached GETs, the disk cache and user-scoped keys',
        () async {
      final ApiClient api = ApiClient.instance;
      api.useHttpClientForTesting(MockClient((http.Request request) async {
        if (request.url.path == '/auth/logout') return okJson(<String, dynamic>{});
        return okJson(<String, dynamic>{'profile': 'user-a'});
      }));

      api.setAuthToken('token-a');
      AuthController.instance.setUserForTesting(const UserModel(
        userId: 'user-a',
        username: 'User A',
        avatar: '',
        role: 'user',
      ));
      await api.get('/api/profile');
      expect(api.cacheEntryCount, 1);

      await LocalStorage.instance.setString('active_guild_id', 'guild-a');
      await LocalStorage.instance.setString('fcm_device_id', 'device-a');
      await CacheDatabase.instance.saveCachedMessages('channel-a', <Map<String, dynamic>>[
        <String, dynamic>{'id': 'm1', 'content': 'private message'},
      ]);

      await AuthController.instance.logout();

      expect(api.cacheEntryCount, 0);
      expect(api.cacheNamespace, isNull);
      expect(api.authToken, isNull);
      expect(LocalStorage.instance.getString('active_guild_id'), isNull);
      expect(LocalStorage.instance.getString('fcm_device_id'), isNull);
      expect(CacheDatabase.instance.getCachedMessages('channel-a'), isEmpty);
      expect(AuthController.instance.user, isNull);
    });

    test('logout leaves a live voice call', () async {
      VoiceCallService.testMode = true;
      addTearDown(() => VoiceCallService.testMode = false);
      await VoiceCallService.instance.join(
        guildId: 'guild-a',
        channelId: 'voice-a',
        username: 'User A',
      );
      expect(VoiceCallService.instance.isConnected, isTrue);

      final int before = VoiceCallService.instance.leaveCalls;
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request request) async => okJson(<String, dynamic>{})),
      );

      await AuthController.instance.logout();

      expect(VoiceCallService.instance.leaveCalls, greaterThan(before));
      await VoiceCallService.instance.leave();
    });
  });

  group('cold-start session hook', () {
    test('installSessionHooks makes a /auth/user 401 end the session',
        () async {
      ApiClient.instance.onSessionExpired = null;
      expect(ApiClient.instance.onSessionExpired, isNull);

      app.installSessionHooks();
      expect(ApiClient.instance.onSessionExpired, isNotNull);

      AuthController.instance.setUserForTesting(const UserModel(
        userId: 'deep-link-user',
        username: 'Deep Link',
        avatar: '',
        role: 'user',
      ));
      ApiClient.instance.setAuthToken('token');
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request request) async =>
            http.Response('{"error":"expired"}', 401, headers: _json)),
      );

      await expectLater(
        ApiClient.instance.get('/auth/user', useCache: false),
        throwsA(isA<ApiException>()),
      );

      expect(AuthController.instance.user, isNull);
      expect(AuthController.instance.errorMessage, isNotNull);
    });
  });
}
