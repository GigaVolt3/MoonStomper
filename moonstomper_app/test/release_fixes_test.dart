import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/core/updates/update_service.dart';

const Map<String, String> _json = <String, String>{
  'content-type': 'application/json',
};

UserModel _user(String id) =>
    UserModel(userId: id, username: id, avatar: '', role: 'member');

http.Response _okJson(Object body) =>
    http.Response(jsonEncode(body), 200, headers: _json);

class _FakeHttpClient extends http.BaseClient {
  _FakeHttpClient(this._handler);
  final Future<http.StreamedResponse> Function(http.BaseRequest req) _handler;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      _handler(request);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('refreshUser keeps the session unless the server says it is gone', () {
    final AuthController auth = AuthController.instance;

    setUp(() {
      ApiClient.instance.onSessionExpired = null;
      ApiClient.instance.setAuthToken('test-token');
      auth.setUserForTesting(_user('a'));
    });

    test('network errors, timeouts and 5xx keep the signed-in user', () async {
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async {
          if (r.url.path.contains('timeout')) throw TimeoutException('slow');
          throw const SocketException('offline');
        }),
      );
      expect(await auth.refreshUser(), isTrue);
      expect(auth.user?.userId, 'a');

      for (final int status in <int>[500, 502, 503]) {
        ApiClient.instance.useHttpClientForTesting(
          MockClient((http.Request r) async =>
              http.Response('{"error":"temporary"}', status, headers: _json)),
        );
        expect(await auth.refreshUser(), isTrue);
        expect(auth.user?.userId, 'a');
      }

      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async {
          throw TimeoutException('slow');
        }),
      );
      expect(await auth.refreshUser(), isTrue);
      expect(auth.user?.userId, 'a');
    });

    test('401, 403 and loggedIn:false sign the user out', () async {
      for (final int status in <int>[401, 403]) {
        auth.setUserForTesting(_user('a'));
        ApiClient.instance.setAuthToken('test-token');
        ApiClient.instance.useHttpClientForTesting(
          MockClient((http.Request r) async =>
              http.Response('{"error":"expired"}', status, headers: _json)),
        );
        expect(await auth.refreshUser(), isFalse);
        expect(auth.user, isNull);
      }

      auth.setUserForTesting(_user('a'));
      ApiClient.instance.setAuthToken('test-token');
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async =>
            _okJson(<String, dynamic>{'loggedIn': false})),
      );
      expect(await auth.refreshUser(), isFalse);
      expect(auth.user, isNull);
    });
  });

  group('messages reset and conversation switching', () {
    setUp(() {
      ApiClient.instance.setAuthToken('test-token');
    });

    test('reset clears blocks and the failed-send key', () async {
      final Map<String, dynamic> firstBody = <String, dynamic>{};
      final Map<String, dynamic> secondBody = <String, dynamic>{};
      int posts = 0;
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async {
          if (r.method == 'GET' && r.url.path == '/api/messages/blocks') {
            return _okJson(<String, dynamic>{
              'blocks': <dynamic>[
                <String, dynamic>{'userId': 'blocked-1'},
              ],
            });
          }
          if (r.method == 'POST' && r.url.path.endsWith('/messages')) {
            posts++;
            final Map<String, dynamic> body =
                jsonDecode(r.body) as Map<String, dynamic>;
            if (posts == 1) {
              firstBody.addAll(body);
              return http.Response('{"error":"no"}', 500, headers: _json);
            }
            secondBody.addAll(body);
            return _okJson(<String, dynamic>{
              'message': <String, dynamic>{
                'id': 'm2',
                'conversationId': 'a',
                'content': 'hello',
                'mine': true,
              },
            });
          }
          return _okJson(<String, dynamic>{'messages': <dynamic>[]});
        }),
      );

      final MessagesController c = MessagesController.instance..reset();
      await c.loadBlocks();
      expect(c.isBlocked('blocked-1'), isTrue);
      await c.selectConversation('a');
      expect(await c.sendOrEditMessage('hello'), isFalse);

      c.reset();
      expect(c.isBlocked('blocked-1'), isFalse);
      expect(c.isSending, isFalse);
      expect(c.isUploading, isFalse);

      await c.selectConversation('a');
      expect(await c.sendOrEditMessage('hello'), isTrue);
      expect(secondBody['clientId'], isNot(firstBody['clientId']));
    });

    test('reset clears an in-flight send flag', () async {
      final Completer<http.Response> reply = Completer<http.Response>();
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async {
          if (r.method == 'POST' && r.url.path.endsWith('/messages')) {
            return reply.future;
          }
          return _okJson(<String, dynamic>{'messages': <dynamic>[]});
        }),
      );
      final MessagesController c = MessagesController.instance..reset();
      await c.selectConversation('a');
      final Future<bool> sending = c.sendOrEditMessage('hello');
      await Future<void>.delayed(Duration.zero);
      expect(c.isSending, isTrue);
      c.reset();
      expect(c.isSending, isFalse);
      reply.complete(http.Response('{"error":"no"}', 500, headers: _json));
      await sending;
      expect(c.isSending, isFalse);
    });

    test('an older conversation answer cannot overwrite the open chat',
        () async {
      final Map<String, Completer<http.Response>> details =
          <String, Completer<http.Response>>{};
      final Map<String, Completer<http.Response>> messages =
          <String, Completer<http.Response>>{};
      ApiClient.instance.useHttpClientForTesting(
        MockClient((http.Request r) async {
          final String path = r.url.path;
          if (r.method == 'GET' && path == '/api/messages/conversations/a') {
            return (details['a'] ??= Completer<http.Response>()).future;
          }
          if (r.method == 'GET' && path == '/api/messages/conversations/b') {
            return (details['b'] ??= Completer<http.Response>()).future;
          }
          if (r.method == 'GET' &&
              path == '/api/messages/conversations/a/messages') {
            return (messages['a'] ??= Completer<http.Response>()).future;
          }
          if (r.method == 'GET' &&
              path == '/api/messages/conversations/b/messages') {
            return (messages['b'] ??= Completer<http.Response>()).future;
          }
          return _okJson(<String, dynamic>{});
        }),
      );

      final MessagesController c = MessagesController.instance..reset();
      final Future<void> first = c.selectConversation('a');
      await Future<void>.delayed(Duration.zero);
      final Future<void> second = c.selectConversation('b');
      for (int i = 0;
          i < 20 &&
              (details['a'] == null ||
                  details['b'] == null ||
                  messages['a'] == null ||
                  messages['b'] == null);
          i++) {
        await Future<void>.delayed(Duration.zero);
      }

      details['b']!.complete(_okJson(<String, dynamic>{
        'conversation': <String, dynamic>{'id': 'b', 'type': 'dm', 'title': 'B'},
        'members': <dynamic>[
          <String, dynamic>{'id': 'member-b', 'username': 'mb'},
        ],
        'myRole': 'admin',
      }));
      messages['b']!.complete(_okJson(<String, dynamic>{
        'messages': <dynamic>[
          <String, dynamic>{
            'id': 'mb1',
            'conversationId': 'b',
            'content': 'from b',
            'mine': false,
          },
        ],
      }));
      await second;
      expect(c.activeId, 'b');
      expect(c.isLoadingMessages, isFalse);

      details['a']!.complete(_okJson(<String, dynamic>{
        'conversation': <String, dynamic>{'id': 'a', 'type': 'dm', 'title': 'A'},
        'members': <dynamic>[
          <String, dynamic>{'id': 'member-a', 'username': 'ma'},
        ],
        'myRole': 'member',
      }));
      messages['a']!.complete(_okJson(<String, dynamic>{
        'messages': <dynamic>[
          <String, dynamic>{
            'id': 'ma1',
            'conversationId': 'a',
            'content': 'from a',
            'mine': false,
          },
        ],
      }));
      await first;

      expect(c.activeId, 'b');
      expect(c.activeConversation?.id, 'b');
      expect(c.members.single.id, 'member-b');
      expect(c.myRole, 'admin');
      expect(c.messages.single.conversationId, 'b');
      expect(c.isLoadingMessages, isFalse);
    });
  });

  group('Windows updates require a valid SHA-256', () {
    late Directory tempDir;

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('ms_release_fix_');
    });

    tearDown(() async {
      if (await tempDir.exists()) {
        await tempDir.delete(recursive: true);
      }
    });

    test('refuses to download Setup.exe without a manifest SHA-256', () async {
      final Directory nsisDir =
          Directory('${tempDir.path}/Programs/MoonStomper')..createSync(recursive: true);
      File('${nsisDir.path}/Uninstall.exe').writeAsStringSync('uninst');
      final File exe = File('${nsisDir.path}/moonstomper_app.exe')
        ..writeAsStringSync('exe');
      int requests = 0;
      final WindowsVelopackUpdater updater = WindowsVelopackUpdater(
        executablePathOverride: exe.path,
        downloader: ResumableDownloader(
          clientFactory: () => _FakeHttpClient((http.BaseRequest r) async {
            requests++;
            return http.StreamedResponse(
              Stream<List<int>>.value(utf8.encode('setup')),
              200,
            );
          }),
        ),
      );
      final UpdateManifest manifest = UpdateManifest.fromJson(<String, dynamic>{
        'installedVersion': '1.0.0',
        'latestVersion': '1.1.0',
        'updateAvailable': true,
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/pc',
        'fileSize': 5,
      });

      await expectLater(
        updater.prepareUpdate(
          manifest: manifest,
          installedVersion: '1.0.0',
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
          cancelToken: CancellationToken(),
        ),
        throwsA(isA<ResumableDownloadException>().having(
          (ResumableDownloadException e) => e.message,
          'message',
          allOf(contains('could not be checked'), contains('not installed')),
        )),
      );
      expect(requests, 0);
    });

    test('refuses a full Velopack package without a SHA-256', () async {
      final Directory root = Directory('${tempDir.path}/MoonStomper')
        ..createSync(recursive: true);
      File('${root.path}/Update.exe').writeAsStringSync('stub');
      File('${root.path}/sq.version').writeAsStringSync('1.0.0');
      final Directory current = Directory('${root.path}/current')..createSync();
      final File exe = File('${current.path}/moonstomper_app.exe')
        ..writeAsStringSync('exe');
      int requests = 0;
      final WindowsVelopackUpdater updater = WindowsVelopackUpdater(
        executablePathOverride: exe.path,
        downloader: ResumableDownloader(
          clientFactory: () => _FakeHttpClient((http.BaseRequest r) async {
            requests++;
            return http.StreamedResponse(
              Stream<List<int>>.value(utf8.encode('pkg')),
              200,
            );
          }),
        ),
      );
      final UpdateManifest manifest = UpdateManifest.fromJson(<String, dynamic>{
        'installedVersion': '1.0.0',
        'latestVersion': '1.1.0',
        'updateAvailable': true,
        'downloadUrl': 'https://moonstepdownload.voltz-01.workers.dev/pc',
        'fileSize': 3,
        'differential': <String, dynamic>{
          'engine': 'velopack',
          'velopackAssets': <Map<String, dynamic>>[
            <String, dynamic>{
              'PackageId': 'MoonStomper',
              'Version': '1.1.0',
              'Type': 'Full',
              'FileName': 'MoonStomper-1.1.0-full.nupkg',
              'Size': 3,
              'SHA256': '',
            },
          ],
        },
      });

      await expectLater(
        updater.prepareUpdate(
          manifest: manifest,
          installedVersion: '1.0.0',
          allowedHosts: const <String>{'moonstepdownload.voltz-01.workers.dev'},
          cancelToken: CancellationToken(),
        ),
        throwsA(isA<ResumableDownloadException>().having(
          (ResumableDownloadException e) => e.message,
          'message',
          allOf(contains('could not be checked'), contains('not installed')),
        )),
      );
      expect(requests, 0);
    });

    test('refuses to launch a prepared update without a SHA-256', () async {
      bool launched = false;
      final WindowsVelopackUpdater updater = WindowsVelopackUpdater(
        executablePathOverride: '${tempDir.path}/missing.exe',
        downloader: ResumableDownloader(),
        detachedStarter: (String exe, List<String> args,
            {String? workingDirectory}) async {
          launched = true;
        },
      );
      final File file = File('${tempDir.path}/Setup.exe')
        ..writeAsStringSync('setup');
      await expectLater(
        updater.applyAndLaunch(
          prepared: WindowsPreparedUpdate(
            packageOrInstaller: file,
            mode: UpdateDeliveryMode.migration,
            downloadedBytes: 5,
            requiresVelopackApply: false,
          ),
          restartAfterApply: true,
        ),
        throwsA(isA<ResumableDownloadException>()),
      );
      expect(launched, isFalse);
    });
  });
}
