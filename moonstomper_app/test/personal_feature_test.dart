import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/personal/personal_repository.dart';
import 'package:moonstomper_app/features/personal/personal_screen.dart';
import 'package:moonstomper_app/widgets/app_card.dart';

Future<dynamic> _fakeTransport(
  String path, {
  required String method,
  dynamic body,
}) async {
  switch (path) {
    case '/api/user/keys':
      return <String, dynamic>{
        'keys': <dynamic>[
          <String, dynamic>{
            'key_id': 'DEFAULT',
            'provider': 'groq (System Env)',
            'status': 'ACTIVE',
            'requests_helped': 0,
            'tokens_contributed': 0,
            'added_at': 1700000000000,
          },
          <String, dynamic>{
            'key_id': 'key-42',
            'provider': 'groq',
            'status': 'DISABLED',
            'requests_helped': '17',
            'tokens_contributed': 2048,
            'added_at': '2026-01-02T00:00:00.000Z',
          },
        ],
      };
    case '/api/user/memory':
      return <String, dynamic>{
        'memories': <dynamic>[
          'plain-string-fact',
          <String, dynamic>{
            'text': 'Prefers tank role',
            'type': 'preference',
            'importance': 8,
            'confidence': 0.92,
            'usage_count': 3,
          },
        ],
        'updatedAt': 1700000000000,
      };
    case '/api/user/commands':
      return <String, dynamic>{
        'history': <dynamic>[
          <String, dynamic>{
            'command_name': 'playercard',
            'success': 1,
            'execution_time': 120,
            'timestamp': 1700000000000,
          },
        ],
        'totals': <String, dynamic>{'total': 4, 'successes': 3},
        'topCommands': <dynamic>[
          <String, dynamic>{'command_name': 'playercard', 'count': 4},
        ],
      };
    case '/api/user/keys/submit':
      return <String, dynamic>{'success': true, 'keyId': 'key-43'};
    case '/api/user/keys/toggle':
      return <String, dynamic>{'success': true};
    default:
      if (path.startsWith('/api/user/keys/')) {
        return <String, dynamic>{'success': true};
      }
      throw StateError('Unexpected personal endpoint: $path');
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('PersonalRepository parsing and validation', () {
    test('parses key rows defensively including string numbers and system key',
        () async {
      final PersonalRepository repo =
          PersonalRepository(transport: _fakeTransport);
      final List<ContributedKey> keys = await repo.loadKeys();

      expect(keys, hasLength(2));
      expect(keys.first.isSystemManaged, isTrue);
      expect(keys.last.requestsHelped, 17);
      expect(keys.last.isActive, isFalse);
      expect(keys.last.addedAt, isA<DateTime>());
    });

    test('parses string and object AI memories with optional metadata', () async {
      final PersonalRepository repo =
          PersonalRepository(transport: _fakeTransport);
      final MemoryOverview overview = await repo.loadMemories();

      expect(overview.memories, hasLength(2));
      expect(overview.memories.first.text, 'plain-string-fact');
      expect(overview.memories.first.importance, 5);
      expect(overview.memories.last.type, 'preference');
      expect(overview.memories.last.confidence, closeTo(0.92, 0.001));
      expect(overview.updatedAt, isA<DateTime>());
    });

    test('computes command success percentage from web payload', () async {
      final PersonalRepository repo =
          PersonalRepository(transport: _fakeTransport);
      final CommandOverview overview = await repo.loadActivity();

      expect(overview.total, 4);
      expect(overview.successPercent, 75);
      expect(overview.history.first.command, 'playercard');
      expect(overview.topCommands.first.count, 4);
    });

    test('rejects empty key locally before any request', () async {
      final PersonalRepository repo =
          PersonalRepository(transport: _fakeTransport);
      expect(repo.submitKey('   '), throwsA(isA<FormatException>()));
    });

    test('surfaces backend errors instead of swallowing them', () async {
      final PersonalRepository repo = PersonalRepository(
        transport: (String path, {required String method, dynamic body}) async {
          return <String, dynamic>{'error': 'Invalid API key'};
        },
      );
      expect(
        repo.submitKey('gsk_bad'),
        throwsA(isA<Exception>().having(
          (Object e) => e.toString(),
          'message',
          contains('Invalid API key'),
        )),
      );
    });
  });

  group('PersonalScreen adaptive rendering', () {
    testWidgets('contribute card does not fill height at 1200dp wide',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(1200, 900);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(
            body: PersonalScreen(
              repository: PersonalRepository(transport: _fakeTransport),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('Contribute key'), findsOneWidget);

      final Finder card = find.ancestor(
        of: find.text('Contribute a Groq API key'),
        matching: find.byType(AppCard),
      );
      expect(card, findsOneWidget);
      expect(tester.getSize(card).height, lessThan(500));
    });

    testWidgets('renders keys, memories and activity tabs from injected data',
        (WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.darkTheme,
          home: Scaffold(
            body: PersonalScreen(
              repository: PersonalRepository(transport: _fakeTransport),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('API keys'), findsWidgets);
      expect(find.text('groq (System Env)'), findsOneWidget);
      expect(find.text('ID: key-42'), findsOneWidget);
      expect(find.text('Managed by server env'), findsOneWidget);

      await tester.tap(find.text('AI memories'));
      await tester.pumpAndSettle();
      expect(find.text('Prefers tank role'), findsOneWidget);
      expect(find.text('92% confidence'), findsOneWidget);

      await tester.tap(find.text('Activity'));
      await tester.pumpAndSettle();
      expect(find.text('Total Commands'), findsOneWidget);
      expect(find.text('75%'), findsOneWidget);
      expect(find.text('/playercard'), findsOneWidget);
    });
  });
}
