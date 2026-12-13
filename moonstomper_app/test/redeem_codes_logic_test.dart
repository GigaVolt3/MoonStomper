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
          throw ApiException(statusCode: 500, message: 'Server error');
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

    final List<FlutterErrorDetails> errors = <FlutterErrorDetails>[];
    final void Function(FlutterErrorDetails)? oldHandler = FlutterError.onError;
    FlutterError.onError = (FlutterErrorDetails details) => errors.add(details);
    addTearDown(() => FlutterError.onError = oldHandler);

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

      expect(find.text('YM4HTEP6H8'), findsAtLeastNWidgets(1));
      expect(find.text('Uncopied 1 of 2'), findsOneWidget);
      expect(find.text('You used 0 of 2'), findsOneWidget);
      expect(find.text('Mark used'), findsNWidgets(2));
    }

    expect(errors, isEmpty);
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
    expect(guestReportErr, 'Sign in to report expired codes.');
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
    expect(ctrl.carouselPositionLabel, 'All Done!');
    expect(copiedValues, <String>['YM4HTEP6H8', 'WEJQM7HX8P']);
    expect(postedUsed, <String>[
      '/api/codes/YM4HTEP6H8/used',
      '/api/codes/WEJQM7HX8P/used',
    ]);
  });
}
