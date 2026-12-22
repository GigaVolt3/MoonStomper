import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:moonstomper_app/core/router/app_router.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/widgets/app_page.dart';
import 'package:moonstomper_app/widgets/app_shell_scaffold.dart';
import 'package:moonstomper_app/widgets/shell_pages.dart';

UserModel _user(String role) => UserModel(
      userId: 'u-$role',
      username: 'tester-$role',
      avatar: '',
      role: role,
    );

const Size _phone = Size(390, 844);
const Size _tablet = Size(820, 1000);
const Size _pc = Size(1440, 900);

/// The real shell with plain pages inside, so only navigation is tested.
GoRouter _router(String location) {
  GoRoute page(String path, [List<RouteBase> routes = const <RouteBase>[]]) =>
      GoRoute(
        path: path,
        builder: (_, GoRouterState s) => Text('page ${s.uri.path}'),
        routes: routes,
      );
  return GoRouter(
    initialLocation: location,
    routes: <RouteBase>[
      page('/login'),
      StatefulShellRoute.indexedStack(
        builder: (_, GoRouterState s, StatefulNavigationShell shell) =>
            AppShellScaffold(navigationShell: shell, currentPath: s.uri.path),
        branches: <StatefulShellBranch>[
          for (final GoRoute r in <GoRoute>[
            page('/home', <RouteBase>[page('codes'), page('search')]),
            page('/events', <RouteBase>[page('tournaments'), page('admin')]),
            page('/guild', <RouteBase>[page('mine'), page('players')]),
            page('/wiki', <RouteBase>[page('admin')]),
            page('/chat'),
            page('/me', <RouteBase>[
              page('notifications'),
              page('settings'),
              page('guild-admin'),
              page('owner'),
            ]),
          ])
            StatefulShellBranch(routes: <RouteBase>[r]),
        ],
      ),
    ],
  );
}

Future<GoRouter> _pump(
    WidgetTester tester, Size size, UserModel? user, String location) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  AuthController.instance.setLoadingForTesting(false);
  AuthController.instance.setUserForTesting(user);
  final GoRouter router = _router(location);
  addTearDown(router.dispose);
  await tester.pumpWidget(MaterialApp.router(
    theme: AppTheme.darkTheme,
    routerConfig: router,
  ));
  await tester.pumpAndSettle();
  return router;
}

String _at(GoRouter r) => r.routerDelegate.currentConfiguration.uri.path;

void main() {
  tearDown(() => AuthController.instance.setUserForTesting(null));

  group('who sees what', () {
    test('the owner gets every option, others only what they can use', () {
      expect(ShellRole.visibleTo(null), isEmpty);
      expect(ShellRole.visibleTo(_user('user')), isEmpty);
      expect(ShellRole.visibleTo(_user('server_admin')),
          <ShellRole>[ShellRole.manage]);
      expect(ShellRole.visibleTo(_user('owner')), ShellRole.values);
    });

    for (final (String device, Size size) in <(String, Size)>[
      ('tablet', _tablet),
      ('PC', _pc),
    ]) {
      testWidgets('$device: management is hidden, not greyed out',
          (WidgetTester tester) async {
        await _pump(tester, size, _user('user'), '/home');
        expect(find.text('Manage'), findsNothing);
        expect(find.text('Admin'), findsNothing);

        AuthController.instance.setUserForTesting(_user('server_admin'));
        await tester.pumpAndSettle();
        expect(find.text('Manage'), findsOneWidget);
        expect(find.text('Admin'), findsNothing);

        AuthController.instance.setUserForTesting(_user('owner'));
        await tester.pumpAndSettle();
        expect(find.text('Manage'), findsOneWidget);
        expect(find.text('Admin'), findsOneWidget);
      });
    }
  });

  group('same sections everywhere', () {
    for (final (String device, Size size) in <(String, Size)>[
      ('phone', _phone),
      ('tablet', _tablet),
      ('PC', _pc),
    ]) {
      testWidgets('$device shows five sections to members',
          (WidgetTester tester) async {
        final GoRouter r = await _pump(tester, size, _user('user'), '/wiki');
        for (final String label in <String>['Home', 'Events', 'Guild', 'Chat']) {
          expect(find.text(label), findsOneWidget, reason: label);
        }
        await tester.tap(find.text('Guild'));
        await tester.pumpAndSettle();
        expect(_at(r), '/guild');
        expect(tester.takeException(), isNull);
      });

      testWidgets('$device shows guests only what works signed out',
          (WidgetTester tester) async {
        final GoRouter r = await _pump(tester, size, null, '/home');
        expect(find.text('Codes'), findsOneWidget);
        expect(find.text('Wiki'), findsOneWidget);
        expect(find.text('Guild'), findsNothing);
        expect(find.text('Chat'), findsNothing);
        expect(find.byKey(const ValueKey<String>('shell-account')),
            findsNothing);
        await tester.tap(find.text('Sign in'));
        await tester.pumpAndSettle();
        expect(_at(r), '/login');
      });
    }

    testWidgets('phone bar and tabs fit at double text size',
        (WidgetTester tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 2;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await _pump(tester, const Size(320, 640), _user('user'), '/guild');
      expect(tester.takeException(), isNull);
      expect(
        tester
            .getSize(find.byKey(const ValueKey<String>('section-tab-/guild')))
            .height,
        greaterThanOrEqualTo(48),
      );
    });
  });

  group('titles, tabs and back', () {
    testWidgets('section tabs switch pages and the picture opens Me',
        (WidgetTester tester) async {
      final GoRouter r = await _pump(tester, _phone, _user('user'), '/guild');
      await tester.tap(find.text('Players'));
      await tester.pumpAndSettle();
      expect(_at(r), '/guild/players');
      await tester.tap(find.byKey(const ValueKey<String>('shell-account')));
      await tester.pumpAndSettle();
      expect(_at(r), '/me');
      expect(find.widgetWithText(AppBar, 'Me'), findsOneWidget);
    });

    testWidgets('system back goes up, then Home, then leaves the app',
        (WidgetTester tester) async {
      bool left = false;
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform, (MethodCall call) async {
        if (call.method == 'SystemNavigator.pop') left = true;
        return null;
      });
      final GoRouter r =
          await _pump(tester, _phone, _user('user'), '/me/settings');
      expect(find.widgetWithText(AppBar, 'Settings'), findsOneWidget);

      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(_at(r), '/me');

      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(_at(r), '/home');
      expect(left, isFalse);

      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(left, isTrue);
    });

    testWidgets('PC: Escape goes up one page and Ctrl+3 opens Guild',
        (WidgetTester tester) async {
      final GoRouter r =
          await _pump(tester, _pc, _user('user'), '/me/settings');
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pumpAndSettle();
      expect(_at(r), '/me');
      await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.digit3);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
      await tester.pumpAndSettle();
      expect(_at(r), '/guild');
    });

    test('every page has a name and a way back to Home', () {
      for (final String path in <String>[
        '/home/codes', '/events/admin', '/guild/upload', '/wiki/admin',
        '/me/wwm/link', '/me/settings/link-device', '/me/owner-tools',
        '/me/guild-rewards/manage',
      ]) {
        expect(ShellPage.of(path).title, isNot('MoonStomper'), reason: path);
        String? at = path;
        for (int i = 0; i < 6 && at != '/home'; i++) {
          at = ShellPage.backTarget(at!);
        }
        expect(at, '/home', reason: path);
      }
    });
  });

  testWidgets('old guild links and notifications still open the right page',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1920, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    AuthController.instance.setLoadingForTesting(false);
    AuthController.instance.setUserForTesting(_user('owner'));
    final GoRouter router = AppRouter.createRouter();
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    addTearDown(() async {
      await tester.pumpWidget(const SizedBox.shrink());
      router.dispose();
    });
    const Map<String, String> moved = <String, String>{
      '/me/guild': '/guild/mine',
      '/me/guild-roster': '/guild/players',
      '/me/guild-rewards': '/guild',
      '/me/guild-rewards/upload': '/guild/upload',
      '/me/guild-rewards/manage': '/me/guild-rewards/manage',
      '/guild-rewards': '/guild',
      '/guild-rewards/upload': '/guild/upload',
      '/guild-rewards/manage': '/me/guild-rewards/manage',
      '/guild-roster': '/guild/players',
    };
    for (final MapEntry<String, String> e in moved.entries) {
      router.go(e.key);
      await tester.pump();
      await tester.pump();
      expect(_at(router), e.value, reason: e.key);
    }
    // Screens start delayed requests; let them run out before the test ends.
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 30));
  });

  for (final (String device, Size size) in <(String, Size)>[
    ('phone', _phone),
    ('tablet', _tablet),
    ('PC', _pc),
  ]) {
    testWidgets('$device: every page width uses the same wrapper',
        (WidgetTester tester) async {
      // Wrapping only some pages moved the whole page tree on the way to
      // Chat and could end in "Duplicate GlobalKeys".
      final GoRouter router =
          await _pump(tester, size, _user('user'), '/events');
      final Element before = tester.element(find.byType(AppPage));
      for (final String path in <String>['/chat', '/me/settings', '/events']) {
        router.go(path);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(tester.element(find.byType(AppPage)), same(before));
      }
    });
  }

  testWidgets('Back and Esc close what is open in the page first',
      (WidgetTester tester) async {
    AuthController.instance.setLoadingForTesting(false);
    AuthController.instance.setUserForTesting(_user('user'));
    tester.view.physicalSize = _phone;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final ValueNotifier<bool> open = ValueNotifier<bool>(true);
    addTearDown(open.dispose);
    final GoRouter router = GoRouter(
      initialLocation: '/chat',
      routes: <RouteBase>[
        StatefulShellRoute.indexedStack(
          builder: (_, GoRouterState s, StatefulNavigationShell shell) =>
              AppShellScaffold(navigationShell: shell, currentPath: s.uri.path),
          branches: <StatefulShellBranch>[
            for (final String path in <String>[
              '/home', '/events', '/guild', '/wiki', '/chat', '/me' //
            ])
              StatefulShellBranch(routes: <RouteBase>[
                GoRoute(
                  path: path,
                  builder: (_, __) => ValueListenableBuilder<bool>(
                    valueListenable: open,
                    builder: (_, bool isOpen, __) => PopScope(
                      canPop: !(path == '/chat' && isOpen),
                      onPopInvokedWithResult: (bool didPop, Object? _) {
                        if (!didPop) open.value = false;
                      },
                      child: Text('page $path'),
                    ),
                  ),
                ),
              ]),
          ],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(MaterialApp.router(
        theme: AppTheme.darkTheme, routerConfig: router));
    await tester.pumpAndSettle();

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(open.value, isFalse);
    expect(find.text('page /chat'), findsOneWidget);

    open.value = true;
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(open.value, isFalse);
    expect(find.text('page /chat'), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('page /home'), findsOneWidget);
  });
}
