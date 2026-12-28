import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/redeem_codes/code_repository.dart';
import 'package:moonstomper_app/features/redeem_codes/redeem_codes_logic.dart';
import 'package:moonstomper_app/features/redeem_codes/redeem_codes_screen.dart';

class _MemoryCodesCacheStore implements CodesCacheStore {
  CodesSnapshot? snapshot;
  int lastVisit = 0;
  List<PendingCodeAction> pending = <PendingCodeAction>[];
  List<PendingCodeAction> anonPending = <PendingCodeAction>[];

  @override
  Future<CodesSnapshot?> readSnapshot() async => snapshot;

  @override
  Future<void> writeSnapshot(CodesSnapshot value) async {
    snapshot = value;
  }

  @override
  Future<int> readLastVisit() async => lastVisit;

  @override
  Future<void> writeLastVisit(int timestamp) async {
    lastVisit = timestamp;
  }

  @override
  Future<List<PendingCodeAction>> readPendingActions() async =>
      List<PendingCodeAction>.from(pending);

  @override
  Future<void> writePendingActions(List<PendingCodeAction> actions) async {
    pending = List<PendingCodeAction>.from(actions);
  }

  @override
  Future<List<PendingCodeAction>> readAnonPendingActions() async =>
      List<PendingCodeAction>.from(anonPending);

  @override
  Future<void> clearAnonPendingActions() async {
    anonPending = <PendingCodeAction>[];
  }
}

Map<String, dynamic> _samplePayload({String? usage1}) => <String, dynamic>{
      'authenticated': true,
      'stale': false,
      'updatedAt': '2026-12-12T17:57:01.802Z',
      'codes': <Map<String, dynamic>>[
        <String, dynamic>{
          'code': 'YM4HTEP6H8',
          'status': 'active',
          'addedAt': '2026-12-12T17:56:35.488Z',
          'expiresAt': '2027-01-06T00:00:00.000Z',
          'firstSeenAt': 2000,
          'lastSyncedAt': 2000,
          'usageState': usage1,
        },
        <String, dynamic>{
          'code': 'WEJQM7HX8P',
          'status': 'active',
          'addedAt': '2026-12-12T10:00:00.000Z',
          'expiresAt': null,
          'firstSeenAt': 500,
          'lastSyncedAt': 2000,
          'usageState': null,
        },
        <String, dynamic>{
          'code': 'WWM1114PARTY',
          'status': 'expired',
          'addedAt': '2026-11-15T22:52:16.566Z',
          'expiredAt': '2026-12-05T17:14:26.054Z',
          'firstSeenAt': 100,
          'lastSyncedAt': 2000,
          'usageState': null,
        },
      ],
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('loads codes, tracks new badges since last visit, and filters tabs/search', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore()..lastVisit = 1000;
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return _samplePayload(usage1: 'used');
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 1, 'left': 1, 'total': 2, 'aggregateUsersUsed': 4};
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 5000,
    );
    await ctrl.load();

    expect(ctrl.activeTotalCount, 2);
    expect(ctrl.usedActiveCount, 1);
    expect(ctrl.unusedActiveCount, 1);
    expect(ctrl.expiredCount, 1);
    expect(ctrl.isNewCode(ctrl.allActiveCodes.first), isTrue);
    expect(ctrl.isNewCode(ctrl.allActiveCodes.last), isFalse);
    expect(cache.lastVisit, 5000);

    ctrl.setTab(CodeFilterTab.unused);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code), <String>['WEJQM7HX8P']);

    ctrl.setTab(CodeFilterTab.used);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code), <String>['YM4HTEP6H8']);

    ctrl.setTab(CodeFilterTab.all);
    ctrl.setSearchQuery('wejq');
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code), <String>['WEJQM7HX8P']);
  });

  test('optimistically marks used and rolls back on server rejection', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    bool failPost = true;
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2, 'aggregateUsersUsed': 0};
        }
        if (path.endsWith('/used') && failPost) {
          throw ApiException(statusCode: 400, message: 'Server error');
        }
        if (path.endsWith('/report')) {
          throw ApiException(statusCode: 429, message: 'Rate limited');
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(repository: repo);
    await ctrl.load();
    expect(ctrl.usedActiveCount, 0);

    final String? err = await ctrl.toggleUsed('YM4HTEP6H8');
    expect(err, 'Server error');
    expect(ctrl.usedActiveCount, 0);
    expect(ctrl.allActiveCodes.first.isUsed, isFalse);

    final String? reportErr = await ctrl.reportExpired('YM4HTEP6H8');
    expect(reportErr, 'Rate limited');
    expect(ctrl.allActiveCodes.first.isReportedExpired, isFalse);

    failPost = false;
    final String? okErr = await ctrl.toggleUsed('YM4HTEP6H8');
    expect(okErr, isNull);
    expect(ctrl.usedActiveCount, 1);
    expect(ctrl.allActiveCodes.first.isUsed, isTrue);
  });

  test('a restarting server does not lose what the player marked', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    int? answer = 503;
    final List<String> saved = <String>[];
    final RedeemCodesController ctrl = RedeemCodesController(
      isAuthenticatedFn: () => true,
      repository: CodeRepository(
        cache: cache,
        transport: (String path,
            {required String method,
            Map<String, String>? queryParams,
            dynamic body,
            bool useCache = true}) async {
          if (path == '/api/codes') return _samplePayload();
          if (path.endsWith('/used')) {
            if (answer != null) throw ApiException(statusCode: answer, message: 'No');
            saved.add(path.split('/')[3]);
          }
          return <String, dynamic>{'ok': true};
        },
      ),
    );
    await ctrl.load();
    expect(await ctrl.markUsed('YM4HTEP6H8'), isNull);
    expect(await ctrl.markUsed('WEJQM7HX8P'), isNull);
    expect(ctrl.usedActiveCount, 2);

    // Still restarting, then busy, then an error of its own: nothing is dropped.
    for (final int status in <int>[502, 429, 500]) {
      answer = status;
      expect(await ctrl.flushPendingQueue(), 0);
      expect(cache.pending, hasLength(2));
    }
    answer = null;
    expect(await ctrl.flushPendingQueue(), 2);
    expect(saved, <String>['YM4HTEP6H8', 'WEJQM7HX8P']);
    expect(cache.pending, isEmpty);
  });

  test('serves cached codes offline, queues actions, and replays on reconnect', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    bool online = true;
    final List<String> replayedCalls = <String>[];

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (!online) {
          throw const SocketException('No internet');
        }
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2, 'aggregateUsersUsed': 1};
        }
        replayedCalls.add('$method $path');
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl1 = RedeemCodesController(
      repository: repo,
      nowFn: () => 1000,
    );
    await ctrl1.load();
    expect(ctrl1.isOffline, isFalse);

    // Go offline and load fresh controller from cache
    online = false;
    final RedeemCodesController ctrlOffline = RedeemCodesController(
      repository: repo,
      nowFn: () => 2000,
    );
    await ctrlOffline.load();
    expect(ctrlOffline.isOffline, isTrue);
    expect(ctrlOffline.activeTotalCount, 2);

    // Mark used while offline -> queued & saved optimistically
    final String? offlineErr = await ctrlOffline.toggleUsed('WEJQM7HX8P');
    expect(offlineErr, isNull);
    expect(ctrlOffline.pendingActions, hasLength(1));
    expect(ctrlOffline.pendingActions.first.code, 'WEJQM7HX8P');
    expect(ctrlOffline.pendingActions.first.action, 'mark_used');
    expect(ctrlOffline.usedActiveCount, 1);

    // Reconnect and reload -> replays queued mark_used
    online = true;
    await ctrlOffline.load(forceRefresh: true);
    expect(ctrlOffline.isOffline, isFalse);
    expect(ctrlOffline.pendingActions, isEmpty);
    expect(replayedCalls, <String>['POST /api/codes/WEJQM7HX8P/used']);
  });

  test('marks unavailable when backend returns 503 CODES_DISABLED', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        throw ApiException(
          statusCode: 503,
          message: 'Redeem codes feature is currently unavailable.',
          data: <String, dynamic>{'code': 'CODES_DISABLED'},
        );
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(repository: repo);
    await ctrl.load();
    expect(ctrl.isUnavailable, isTrue);
  });

  testWidgets('RedeemCodesScreen renders cleanly at 1280x800, 800x600, and 360x640',
      (WidgetTester tester) async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2, 'aggregateUsersUsed': 3};
        }
        return <String, dynamic>{'ok': true};
      },
    );

    addTearDown(tester.view.reset);
    for (final Size vp in const <Size>[Size(1280, 800), Size(800, 600), Size(360, 640)]) {
      tester.view.physicalSize = vp;
      tester.view.devicePixelRatio = 1.0;

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(body: RedeemCodesScreen(repository: repo)),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      expect(find.text('YM4HTEP6H8'), findsAtLeastNWidgets(1));
      expect(find.text('Uncopied 1 of 2'), findsOneWidget);
      expect(find.text('You used 0 of 2'), findsOneWidget);
      // Cards are built as they come near the screen, so scroll to one.
      int drags = 0;
      while (find.text('Mark used').evaluate().isEmpty && drags < 20) {
        await tester.drag(
            find.byType(Scrollable).first, const Offset(0, -200));
        await tester.pumpAndSettle();
        drags++;
      }
      expect(tester.takeException(), isNull);
      expect(find.text('Mark used'), findsAtLeastNWidgets(1));
    }
  });

  testWidgets('report sheet sends the picked reason and marks the code Reported',
      (WidgetTester tester) async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final List<Map<String, dynamic>> reportBodies = <Map<String, dynamic>>[];
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2};
        }
        if (path.endsWith('/report')) {
          reportBodies.add(Map<String, dynamic>.from(body as Map));
          return <String, dynamic>{
            'ok': true,
            'code': 'YM4HTEP6H8',
            'state': 'reported_expired',
            'reason': 'wrong',
            'reportedAt': 8000,
          };
        }
        return <String, dynamic>{'ok': true};
      },
    );
    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      isAuthenticatedFn: () => true,
    );

    tester.view.physicalSize = const Size(800, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(body: RedeemCodesScreen(controller: ctrl)),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Report').first);
    await tester.pumpAndSettle();

    expect(find.text('Report this code'), findsOneWidget);
    for (final String label in <String>[
      'Already used',
      'Code does not work',
      'Wrong reward',
      'Expired but listed',
      'Spam or unsafe',
    ]) {
      expect(find.text(label), findsOneWidget);
    }
    expect(find.text('Send report'), findsOneWidget);

    await tester.tap(find.text('Wrong reward'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Send report'));
    await tester.pumpAndSettle();

    expect(reportBodies.single['reason'], 'wrong');
    expect(reportBodies.single['source'], 'app');
    expect(find.text('View report'), findsAtLeastNWidgets(1));
    expect(ctrl.reportedActiveCount, 1);
  });

  test('guest mode stores marks locally and migrates anon queue after sign-in',
      () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    bool signedIn = false;
    final List<String> networkWrites = <String>[];

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') {
          return <String, dynamic>{
            ..._samplePayload(),
            'authenticated': signedIn,
          };
        }
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{
            'used': 0,
            'left': 2,
            'total': 2,
            'aggregateUsersUsed': 0,
          };
        }
        networkWrites.add('$method $path');
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController guestCtrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 1000,
      isAuthenticatedFn: () => signedIn,
    );
    await guestCtrl.load();
    expect(guestCtrl.isGuest, isTrue);

    expect(await guestCtrl.toggleUsed('YM4HTEP6H8'), isNull);
    expect(guestCtrl.usedActiveCount, 1);
    expect(networkWrites, isEmpty);
    expect(cache.pending.map((PendingCodeAction a) => a.code), <String>['YM4HTEP6H8']);

    final String? guestReportErr = await guestCtrl.reportExpired('WEJQM7HX8P');
    expect(guestReportErr, 'Sign in to report codes.');
    expect(networkWrites, isEmpty);

    // Move guest pending into anonPending and simulate signing into an account.
    cache.anonPending = List<PendingCodeAction>.from(cache.pending);
    cache.pending = <PendingCodeAction>[];
    signedIn = true;

    final RedeemCodesController authCtrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 2000,
      isAuthenticatedFn: () => signedIn,
    );
    await authCtrl.load();
    expect(authCtrl.isGuest, isFalse);
    expect(cache.anonPending, isEmpty);
    expect(networkWrites, <String>['POST /api/codes/YM4HTEP6H8/used']);
  });

  test('quick-copy carousel cycles through uncopied codes, marks used, and hits All Done',
      () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final List<String> copiedValues = <String>[];
    final List<String> postedUsed = <String>[];

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2, 'aggregateUsersUsed': 1};
        }
        if (method == 'POST' && path.endsWith('/used')) {
          postedUsed.add(path);
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      isAuthenticatedFn: () => true,
    );
    await ctrl.load();

    expect(ctrl.carouselCode, 'YM4HTEP6H8');
    expect(ctrl.carouselPositionLabel, 'Uncopied 1 of 2');

    // Cycle Next -> Previous across uncopied and active codes.
    ctrl.moveCarousel(1, preferUnused: true);
    expect(ctrl.carouselCode, 'WEJQM7HX8P');
    ctrl.moveCarousel(-1, preferUnused: false);
    expect(ctrl.carouselCode, 'YM4HTEP6H8');

    // Copy & advance first uncopied code -> marks used & advances to WEJQM7HX8P.
    final CarouselCopyResult first = await ctrl.copyAndAdvanceCarousel(
      copyClipboard: (String code) async => copiedValues.add(code),
    );
    expect(first.copiedCode, 'YM4HTEP6H8');
    expect(first.nextCode, 'WEJQM7HX8P');
    expect(ctrl.lastCopiedCode, 'YM4HTEP6H8');
    expect(ctrl.carouselCode, 'WEJQM7HX8P');
    expect(ctrl.carouselPositionLabel, 'Uncopied 1 of 1');

    // Copy & advance final uncopied code -> marks used & switches to All Done.
    final CarouselCopyResult second = await ctrl.copyAndAdvanceCarousel(
      copyClipboard: (String code) async => copiedValues.add(code),
    );
    expect(second.copiedCode, 'WEJQM7HX8P');
    expect(second.nextCode, isNull);
    expect(ctrl.carouselCode, isNull);
    expect(ctrl.carouselEntry, isNull);
    expect(ctrl.carouselPositionLabel, 'All done');
    expect(copiedValues, <String>['YM4HTEP6H8', 'WEJQM7HX8P']);
    expect(postedUsed, <String>[
      '/api/codes/YM4HTEP6H8/used',
      '/api/codes/WEJQM7HX8P/used',
    ]);
  });

  test('reporting sends the chosen reason, stores it, and filters as Reported', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final List<Map<String, dynamic>> reportBodies = <Map<String, dynamic>>[];
    final Map<String, dynamic> payload = _samplePayload();

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return payload;
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2};
        }
        if (path.endsWith('/report')) {
          reportBodies.add(Map<String, dynamic>.from(body as Map));
          return <String, dynamic>{
            'ok': true,
            'code': 'WEJQM7HX8P',
            'state': 'reported_expired',
            'reason': 'wrong',
            'reportedAt': 9000,
          };
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 9000,
      isAuthenticatedFn: () => true,
    );
    await ctrl.load();

    expect(await ctrl.reportExpired('WEJQM7HX8P', reason: 'wrong'), isNull);
    expect(reportBodies.single['reason'], 'wrong');
    expect(reportBodies.single['source'], 'app');

    final RedeemCodeEntry reported =
        ctrl.allActiveCodes.firstWhere((RedeemCodeEntry c) => c.code == 'WEJQM7HX8P');
    expect(reported.isReported, isTrue);
    expect(reported.reportReason, 'wrong');
    expect(ctrl.statusOf(reported), 'reported');
    expect(ctrl.reportedActiveCount, 1);
    expect(ctrl.unusedActiveCount, 1);

    ctrl.setTab(CodeFilterTab.reported);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code),
        <String>['WEJQM7HX8P']);

    ctrl.setTab(CodeFilterTab.unused);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code),
        isNot(contains('WEJQM7HX8P')));

    // The reported code is not offered by the carousel.
    expect(ctrl.carouselCode, isNot('WEJQM7HX8P'));
  });

  test('queues an offline report with its reason and replays it on reconnect', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    bool online = true;
    final List<Map<String, dynamic>> reportBodies = <Map<String, dynamic>>[];

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (!online) throw const SocketException('No internet');
        if (path == '/api/codes' && method == 'GET') return _samplePayload();
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 2, 'total': 2};
        }
        if (path.endsWith('/report')) {
          reportBodies.add(Map<String, dynamic>.from(body as Map));
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 7000,
      isAuthenticatedFn: () => true,
    );
    await ctrl.load();

    online = false;
    expect(await ctrl.reportExpired('WEJQM7HX8P', reason: 'spam'), isNull);
    expect(ctrl.isOffline, isTrue);
    expect(cache.pending.single.action, 'report_expired');
    expect(cache.pending.single.reason, 'spam');
    expect(ctrl.allActiveCodes
        .firstWhere((RedeemCodeEntry c) => c.code == 'WEJQM7HX8P')
        .reportReason, 'spam');

    online = true;
    final int replayed = await ctrl.flushPendingQueue();
    expect(replayed, 1);
    expect(reportBodies.single['reason'], 'spam');
    expect(cache.pending, isEmpty);
  });

  test('used codes go to the end of the active list, in every sort order', () async {
    Map<String, dynamic> code(String name, int seen, {String? usage}) => <String, dynamic>{
          'code': name,
          'status': 'active',
          'firstSeenAt': seen,
          'usageState': usage,
        };
    final RedeemCodesController ctrl = RedeemCodesController(
      isAuthenticatedFn: () => true,
      repository: CodeRepository(
        cache: _MemoryCodesCacheStore(),
        transport: (String path,
                {required String method,
                Map<String, String>? queryParams,
                dynamic body,
                bool useCache = true}) async =>
            path == '/api/codes'
                ? <String, dynamic>{
                    'authenticated': true,
                    'codes': <Map<String, dynamic>>[
                      code('AAAA-USED', 900, usage: 'used'),
                      code('BBBB-OPEN', 100),
                      code('CCCC-USED', 800, usage: 'used'),
                      code('DDDD-OPEN', 200),
                    ],
                  }
                : <String, dynamic>{'ok': true},
      ),
    );
    await ctrl.load();
    List<String> shown() =>
        ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code).toList();

    expect(shown(), <String>['DDDD-OPEN', 'BBBB-OPEN', 'AAAA-USED', 'CCCC-USED']);
    ctrl.setSort(CodeSort.az);
    expect(shown(), <String>['BBBB-OPEN', 'DDDD-OPEN', 'AAAA-USED', 'CCCC-USED']);

    // Marking one moves it to the used ones at once.
    await ctrl.markUsed('BBBB-OPEN');
    expect(shown(), <String>['DDDD-OPEN', 'AAAA-USED', 'BBBB-OPEN', 'CCCC-USED']);
  });

  test('sorts by newest, expiring and A-Z and keeps a saved timestamp for offline', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final Map<String, dynamic> payload = <String, dynamic>{
      'authenticated': true,
      'stale': false,
      'updatedAt': '2026-12-12T17:57:01.802Z',
      'codes': <Map<String, dynamic>>[
        <String, dynamic>{
          'code': 'ZZZ-LATE',
          'status': 'active',
          'expiresAt': '2027-03-01T00:00:00.000Z',
          'firstSeenAt': 100,
        },
        <String, dynamic>{
          'code': 'AAA-SOON',
          'status': 'active',
          'expiresAt': '2026-12-14T00:00:00.000Z',
          'firstSeenAt': 300,
        },
        <String, dynamic>{
          'code': 'MMM-NOEXP',
          'status': 'active',
          'firstSeenAt': 200,
        },
      ],
    };

    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return payload;
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 3, 'total': 3};
        }
        return <String, dynamic>{'ok': true};
      },
    );

    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 4242,
      isAuthenticatedFn: () => true,
    );
    await ctrl.load();

    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code),
        <String>['AAA-SOON', 'MMM-NOEXP', 'ZZZ-LATE']);

    ctrl.setSort(CodeSort.az);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code),
        <String>['AAA-SOON', 'MMM-NOEXP', 'ZZZ-LATE']);

    ctrl.setSort(CodeSort.expiring);
    expect(ctrl.filteredActiveCodes.map((RedeemCodeEntry c) => c.code),
        <String>['AAA-SOON', 'ZZZ-LATE', 'MMM-NOEXP']);

    expect(cache.snapshot?.savedAt, 4242);
    expect(ctrl.savedAt, 4242);
  });

  test('shows expired codes newest first', () async {
    final _MemoryCodesCacheStore cache = _MemoryCodesCacheStore();
    final Map<String, dynamic> payload = <String, dynamic>{
      'authenticated': true,
      'stale': false,
      'updatedAt': '2026-12-12T17:57:01.802Z',
      'codes': <Map<String, dynamic>>[
        <String, dynamic>{
          'code': 'OLD-CODE',
          'status': 'expired',
          'addedAt': '2026-11-01T00:00:00.000Z',
          'expiredAt': '2026-11-08T00:00:00.000Z',
          'firstSeenAt': 100,
        },
        <String, dynamic>{
          'code': 'NEW-CODE',
          'status': 'expired',
          'addedAt': '2026-12-01T00:00:00.000Z',
          'expiredAt': '2026-12-08T00:00:00.000Z',
          'firstSeenAt': 300,
        },
        <String, dynamic>{
          'code': 'MID-CODE',
          'status': 'expired',
          'addedAt': '2026-11-15T00:00:00.000Z',
          'expiredAt': '2026-11-22T00:00:00.000Z',
          'firstSeenAt': 200,
        },
      ],
    };
    final CodeRepository repo = CodeRepository(
      cache: cache,
      transport: (String path,
          {required String method,
          Map<String, String>? queryParams,
          dynamic body,
          bool useCache = true}) async {
        if (path == '/api/codes' && method == 'GET') return payload;
        if (path == '/api/codes/stats' && method == 'GET') {
          return <String, dynamic>{'used': 0, 'left': 0, 'total': 0};
        }
        return <String, dynamic>{'ok': true};
      },
    );
    final RedeemCodesController ctrl = RedeemCodesController(
      repository: repo,
      nowFn: () => 5000,
      isAuthenticatedFn: () => true,
    );
    await ctrl.load();
    expect(ctrl.filteredExpiredCodes.map((RedeemCodeEntry c) => c.code),
        <String>['NEW-CODE', 'MID-CODE', 'OLD-CODE']);
  });
}
