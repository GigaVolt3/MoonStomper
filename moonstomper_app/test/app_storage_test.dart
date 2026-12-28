import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/cache/app_storage.dart';
import 'package:moonstomper_app/core/cache/cache_database.dart';
import 'package:moonstomper_app/core/storage/local_storage.dart';
import 'package:moonstomper_app/core/storage/safe_json_file.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/core/updates/update_service.dart';
import 'package:moonstomper_app/features/settings/storage_card.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final CacheDatabase cache = CacheDatabase.instance;
  late AppStorage storage;

  List<Map<String, dynamic>> messages(int kilobytes) => <Map<String, dynamic>>[
        <String, dynamic>{'id': '1', 'content': 'x' * (kilobytes * 1024)},
      ];

  Future<void> addUnsent() async {
    await cache.queueOutgoingMessage(
        clientId: 'c1', guildId: 'g', channelId: 'a', content: 'not sent yet');
    await cache.savePendingCodeActions('me', <Map<String, dynamic>>[
      <String, dynamic>{'code': 'AAAA1111', 'action': 'mark_used', 'queuedAt': 1},
    ]);
  }

  /// Real file work and the pump take turns until both are done.
  Future<void> filesWritten(WidgetTester tester) async {
    for (int i = 0; i < 15; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 20));
    }
  }

  setUp(() async {
    await cache.init();
    await cache.clearAllCache();
    await LocalStorage.instance.remove('storage_limit_mb');
    storage = AppStorage(
      updates: UpdateService.forTesting(isWindowsOverride: false, isAndroidOverride: true),
    );
  });

  test('clear removes copies of server data and keeps what was not sent', () async {
    await cache.saveCachedMessages('a', messages(10));
    await cache.saveCachedWikiPage('guide', <String, dynamic>{'title': 'Guide'});
    await cache.saveCachedCodesPayload('me', <String, dynamic>{'codes': <String>['A']});
    await cache.setLastSyncTime('wiki_cursor', 123);
    await addUnsent();
    expect((await storage.measure()).total, greaterThan(10 * 1024));

    await storage.clear();

    final AppStorageUsage after = await storage.measure();
    expect(after.total, 0);
    expect(after.unsent, 2);
    expect(cache.getPendingOutboxMessages().single['content'], 'not sent yet');
    expect(cache.getPendingCodeActions('me'), hasLength(1));
    // Otherwise the next sync asks only for changed guides.
    expect(cache.getLastSyncTime('wiki_cursor'), 0);
  });

  test('over the limit, the ones opened longest ago go first', () async {
    for (final String id in <String>['oldest', 'middle', 'newest']) {
      await cache.saveCachedMessages(id, messages(400));
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    // Opening it makes it the newest.
    cache.getCachedMessages('oldest');
    await addUnsent();

    await cache.trim(maxBytes: 900 * 1024);
    expect(cache.getCachedMessages('middle'), isEmpty);
    expect(cache.getCachedMessages('oldest'), isNotEmpty);
    expect(cache.getCachedMessages('newest'), isNotEmpty);

    await cache.trim(maxBytes: 0);
    expect(cache.messageBytes, 0);
    expect(cache.unsentCount, 2);
  });

  test('what nobody opened for 30 days goes, even below the limit', () async {
    await cache.saveCachedMessages('a', messages(1));
    final DateTime now = DateTime.now();
    await storage.cleanUp(now: now.add(const Duration(days: 29)));
    expect(cache.messageBytes, greaterThan(0));
    await storage.cleanUp(now: now.add(const Duration(days: 31)));
    expect(cache.messageBytes, 0);
  });

  test('the limit is remembered and has a sane default', () async {
    expect(storage.limitMb, AppStorage.defaultLimit);
    await storage.setLimitMb(50);
    expect(storage.limitMb, 50);
    await LocalStorage.instance.setInt('storage_limit_mb', 99999);
    expect(storage.limitMb, AppStorage.defaultLimit);
  });

  test('a file is complete after many writes at once, and never empty', () async {
    final Directory dir = await Directory.systemTemp.createTemp('ms-json-');
    addTearDown(() => dir.delete(recursive: true));
    final SafeJsonFile file = SafeJsonFile(File('${dir.path}/data.json'));
    final Map<String, dynamic> data = <String, dynamic>{};
    final List<Future<void>> writes = <Future<void>>[];
    for (int i = 0; i < 50; i++) {
      data['k$i'] = 'v' * 2000;
      writes.add(file.write(() => data));
      if (i % 10 == 0) await Future<void>.delayed(Duration.zero);
      if (file.file.existsSync()) {
        expect(jsonDecode(file.file.readAsStringSync()), isA<Map<String, dynamic>>());
      }
    }
    await Future.wait(writes);
    expect((await file.read())!.length, 50);
    expect(dir.listSync(), hasLength(1));
  });

  testWidgets('the card shows sizes, keeps unsent things and clears',
      (WidgetTester tester) async {
    await tester.runAsync(() async {
      await cache.saveCachedMessages('a', messages(2048));
      await addUnsent();
    });
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: Scaffold(body: SingleChildScrollView(child: StorageSection(storage: storage))),
    ));
    await filesWritten(tester);
    expect(find.text('2.0 MB on this device'), findsOneWidget);
    expect(find.textContaining('2 items are not on the server yet'), findsOneWidget);
    await tester.tap(find.text('Clear 2.0 MB'));
    await filesWritten(tester);
    expect(find.text('Nothing to clear'), findsOneWidget);
    expect(find.text('Storage cleared.'), findsOneWidget);
    expect(cache.unsentCount, 2);
  });
}
