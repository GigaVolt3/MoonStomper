import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/redeem_codes/auto_claim.dart';
import 'package:moonstomper_app/features/redeem_codes/auto_claim_card.dart';
import 'package:moonstomper_app/features/redeem_codes/code_repository.dart';
import 'package:moonstomper_app/features/redeem_codes/redeem_codes_logic.dart';
import 'package:moonstomper_app/widgets/app_button.dart';

class _NoCache implements CodesCacheStore {
  @override
  Future<CodesSnapshot?> readSnapshot() async => null;
  @override
  Future<void> writeSnapshot(CodesSnapshot value) async {}
  @override
  Future<int> readLastVisit() async => 0;
  @override
  Future<void> writeLastVisit(int timestamp) async {}
  @override
  Future<List<PendingCodeAction>> readPendingActions() async => <PendingCodeAction>[];
  @override
  Future<void> writePendingActions(List<PendingCodeAction> actions) async {}
  @override
  Future<List<PendingCodeAction>> readAnonPendingActions() async => <PendingCodeAction>[];
  @override
  Future<void> clearAnonPendingActions() async {}
}

/// Stands in for the native helper: connects like it and says what it is told.
class _FakeHost implements AutoClaimHost {
  bool gameRunning = true;
  bool supported = true;
  int broughtToFront = 0;
  int launches = 0;
  String? sayToken;
  Socket? socket;
  final List<String> received = <String>[];
  final StreamController<String> _lines = StreamController<String>.broadcast();

  @override
  bool get isSupported => supported;
  @override
  Future<bool> isGameRunning() async => gameRunning;
  @override
  Future<void> bringAppToFront() async => broughtToFront++;

  @override
  Future<void> launch({required int port, required String token}) async {
    launches++;
    final Socket s = await Socket.connect(InternetAddress.loopbackIPv4, port);
    socket = s;
    s
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen((String line) {
      received.add(line);
      _lines.add(line);
    }, onError: (Object _) {});
    s.write('hello ${sayToken ?? token}\n');
  }

  Future<void> hears(String line) async {
    if (received.contains(line)) return;
    await _lines.stream.firstWhere((String l) => l == line).timeout(const Duration(seconds: 5));
  }

  void says(List<String> lines) => socket!.write('${lines.join('\n')}\n');
}

Map<String, dynamic> _code(String code, {String? usage, String status = 'active'}) =>
    <String, dynamic>{
      'code': code,
      'status': status,
      'firstSeenAt': 1,
      'lastSyncedAt': 1,
      'usageState': usage,
    };

void main() {
  late _FakeHost host;
  late AutoClaimController claim;
  late RedeemCodesController book;
  late List<String> marked;
  late String account;

  Future<void> until(bool Function() ready) async {
    for (int i = 0; i < 250 && !ready(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
    expect(ready(), isTrue, reason: 'waited five seconds');
  }

  setUp(() async {
    marked = <String>[];
    account = 'player-1';
    host = _FakeHost();
    claim = AutoClaimController(host: host, accountId: () => account);
    book = RedeemCodesController(
      isAuthenticatedFn: () => true,
      repository: CodeRepository(
        cache: _NoCache(),
        transport: (String path,
            {required String method,
            Map<String, String>? queryParams,
            dynamic body,
            bool useCache = true}) async {
          if (path.endsWith('/used')) marked.add(path.split('/')[3]);
          if (path != '/api/codes') return <String, dynamic>{};
          return <String, dynamic>{
            'authenticated': true,
            'codes': <Map<String, dynamic>>[
              _code('AAAA1111'),
              _code('BBBB2222'),
              _code('CCCC3333'),
              _code('DDDD4444'),
              _code('USED5555', usage: 'used'),
              _code('DEAD6666', status: 'expired'),
              _code('BAD CODE\nstart'),
            ],
          };
        },
      ),
    );
    await book.load();
  });

  tearDown(() => host.socket?.destroy());

  test('enters only open, plain codes; used ones on request', () {
    expect(AutoClaimController.codesToClaim(book),
        <String>['AAAA1111', 'BBBB2222', 'CCCC3333', 'DDDD4444']);
    expect(AutoClaimController.codesToClaim(book, includeUsed: true), contains('USED5555'));
  });

  test('counts claimed and already used codes as used, but no others', () async {
    await claim.start(book);
    await host.hears('start');
    expect(host.received.first, 'code AAAA1111');
    host.says(<String>[
      'state finding',
      'trying AAAA1111',
      'result AAAA1111 ok',
      'result BBBB2222 used',
      'result CCCC3333 notFound',
      'message 0 ${base64Encode(<int>[1, 2, 3])}',
      'result DDDD4444 refused 0',
      'result NOTMINE99 ok',
      'done',
    ]);
    await until(() => claim.phase == AutoClaimPhase.finished);
    await until(() => marked.length == 2);

    expect(marked, <String>['AAAA1111', 'BBBB2222']);
    expect(claim.count(ClaimOutcome.claimed), 1);
    expect(claim.codesWith(ClaimOutcome.notFound), <String>['CCCC3333']);
    expect(claim.unreadAnswers.values.single, <String>['DDDD4444']);
    expect(claim.problem, isNull);
    expect(host.broughtToFront, 1);

    await claim.markAsUsed(book, <String>['DDDD4444']);
    expect(marked.last, 'DDDD4444');
    expect(claim.unreadAnswers, isEmpty);
  });

  test('does not ask Windows when the game is not running', () async {
    host.gameRunning = false;
    await claim.start(book);
    expect(claim.phase, AutoClaimPhase.finished);
    expect(claim.problem, contains('Start Where Winds Meet'));
    expect(host.launches, 0);
  });

  test('says so when the permission question was declined', () async {
    await claim.start(book);
    await host.hears('start');
    host.says(<String>['error notAllowed', 'done']);
    await until(() => claim.phase == AutoClaimPhase.finished);
    expect(claim.problem, contains('permission'));
    expect(marked, isEmpty);
  });

  test('ignores a program that does not know the token', () async {
    host.sayToken = 'wrong';
    await claim.start(book);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    expect(claim.phase, AutoClaimPhase.starting);
    expect(host.received, isEmpty);
    claim.stop();
    expect(claim.phase, AutoClaimPhase.finished);
  });

  test('Stop reaches the helper, and a lost helper ends the run', () async {
    await claim.start(book);
    await host.hears('start');
    claim.stop();
    await host.hears('stop');
    host.socket!.destroy();
    await until(() => claim.phase == AutoClaimPhase.finished);
    expect(claim.isRunning, isFalse);
  });

  test('does not mark codes for another account', () async {
    await claim.start(book);
    await host.hears('start');
    account = 'player-2';
    host.says(<String>['result AAAA1111 ok']);
    await host.hears('stop');
    host.says(<String>['stopped', 'done']);
    await until(() => claim.phase == AutoClaimPhase.finished);
    expect(marked, isEmpty);
    expect(claim.problem, contains('account'));
  });

  test('a run goes on when the codes page closes', () async {
    await claim.start(book);
    await host.hears('start');
    expect(claim.keepBook(book), isTrue);
    expect(claim.activeBook, same(book));
    host.says(<String>['result AAAA1111 ok', 'done']);
    await until(() => claim.phase == AutoClaimPhase.finished);
    expect(marked, <String>['AAAA1111']);
    expect(claim.activeBook, isNull);
    expect(claim.keepBook(book), isFalse);
  });

  Future<void> show(WidgetTester tester) => tester.pumpWidget(MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(
          body: SingleChildScrollView(child: AutoClaimCard(claim: claim, book: book)),
        ),
      ));

  testWidgets('explains the permission question before anything starts',
      (WidgetTester tester) async {
    await show(tester);
    expect(find.textContaining('enter 4 codes'), findsOneWidget);
    await tester.tap(find.byType(AppButton));
    await tester.pumpAndSettle();
    expect(find.textContaining('asks for permission once'), findsOneWidget);
    expect(find.text('Claim 4 codes'), findsOneWidget);
    await tester.tap(find.byType(Switch));
    await tester.pump();
    expect(find.text('Claim 5 codes'), findsOneWidget);
    expect(host.launches, 0);

    host.gameRunning = false;
    await tester.tap(find.text('Claim 5 codes'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Start Where Winds Meet first'), findsOneWidget);
    expect(host.launches, 0);
  });

  testWidgets('there is no panel on other systems', (WidgetTester tester) async {
    host.supported = false;
    await show(tester);
    expect(find.text('Auto claim'), findsNothing);
  });
}
