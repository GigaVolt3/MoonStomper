import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('nav destinations cover all wired feature routes', () {
    final Set<String> routes =
        allNavDestinations.map((NavDestinationItem item) => item.route).toSet();
    expect(
      routes,
      containsAll(<String>[
        '/events',
        '/event-admin',
        '/tournaments',
        '/wiki',
        '/wiki-admin',
        '/search',
        '/me/updates',
        '/profile',
        '/ai-chat',
        '/community-chat',
        '/notifications',
        '/personal',
        '/settings',
        '/guild-admin',
        '/owner',
        '/owner-tools',
      ]),
    );
  });

  testWidgets('shell installs desktop shortcuts and mobile swipe-ready body',
      (WidgetTester tester) async {
    final GoRouter router = GoRouter(
      routes: <GoRoute>[
        GoRoute(
          path: '/',
          builder: (BuildContext context, GoRouterState state) =>
              ResponsiveScaffold(
            currentRoute: '/',
            child: const Text('content'),
          ),
        ),
      ],
    );
    await tester.pumpWidget(
      MaterialApp.router(
        theme: AppTheme.darkTheme,
        routerConfig: router,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(CallbackShortcuts), findsOneWidget);
    expect(find.text('content'), findsOneWidget);
  });
}
