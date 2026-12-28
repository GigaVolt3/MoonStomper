import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/router/app_router.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

UserModel _user(String role) => UserModel(
      userId: 'u-$role',
      username: 'tester-$role',
      avatar: '',
      role: role,
    );

void main() {
  final AuthController auth = AuthController.instance;

  setUp(() {
    auth.setUserForTesting(null);
    auth.setLoadingForTesting(false);
  });

  tearDown(() {
    auth.setUserForTesting(null);
    auth.setLoadingForTesting(false);
  });

  group('redirectFor while the role is still loading', () {
    test('owner deep link is not bounced while loading', () {
      auth.setUserForTesting(_user('owner'));
      auth.setLoadingForTesting(true);
      expect(AppRouter.redirectFor(auth, '/owner'), isNull);
      expect(AppRouter.redirectFor(auth, '/owner-tools'), isNull);
    });

    test('admin deep link is not bounced while loading', () {
      auth.setUserForTesting(_user('server_admin'));
      auth.setLoadingForTesting(true);
      expect(AppRouter.redirectFor(auth, '/guild-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/wiki-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/event-admin'), isNull);
    });

    test('no redirect at all while loading, even unauthenticated', () {
      auth.setLoadingForTesting(true);
      expect(AppRouter.redirectFor(auth, '/profile'), isNull);
      expect(AppRouter.redirectFor(auth, '/owner'), isNull);
    });
  });

  group('redirectFor after the role has loaded', () {
    test('owner is allowed on owner routes', () {
      auth.setUserForTesting(_user('owner'));
      expect(AppRouter.redirectFor(auth, '/owner'), isNull);
      expect(AppRouter.redirectFor(auth, '/owner-tools'), isNull);
      expect(AppRouter.redirectFor(auth, '/guild-admin'), isNull);
    });

    test('server admin is allowed on admin routes but not owner routes', () {
      auth.setUserForTesting(_user('server_admin'));
      expect(AppRouter.redirectFor(auth, '/guild-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/wiki-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/event-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/me/guild-admin'), isNull);
      expect(AppRouter.redirectFor(auth, '/owner'), '/me');
      expect(AppRouter.redirectFor(auth, '/owner-tools'), '/me');
      expect(AppRouter.redirectFor(auth, '/me/owner'), '/me');
    });

    test('regular user deep links to owner/admin routes go to /me', () {
      auth.setUserForTesting(_user('user'));
      expect(AppRouter.redirectFor(auth, '/owner'), '/me');
      expect(AppRouter.redirectFor(auth, '/owner-tools'), '/me');
      expect(AppRouter.redirectFor(auth, '/guild-admin'), '/me');
      expect(AppRouter.redirectFor(auth, '/wiki-admin'), '/me');
      expect(AppRouter.redirectFor(auth, '/event-admin'), '/me');
      expect(AppRouter.redirectFor(auth, '/me/guild-admin'), '/me');
      expect(AppRouter.redirectFor(auth, '/me/guild-rewards/manage'), '/me');
      expect(AppRouter.redirectFor(auth, '/wiki/admin'), '/me');
      expect(AppRouter.redirectFor(auth, '/profile'), isNull);
      expect(AppRouter.redirectFor(auth, '/me'), isNull);
      expect(AppRouter.redirectFor(auth, '/events'), isNull);
      expect(AppRouter.redirectFor(auth, '/home'), isNull);
      expect(AppRouter.redirectFor(auth, '/chat'), isNull);
      expect(AppRouter.redirectFor(auth, '/wiki'), isNull);
    });

    test('unauthenticated users go to /login except on public routes', () {
      expect(AppRouter.redirectFor(auth, '/owner'), '/login');
      expect(AppRouter.redirectFor(auth, '/profile'), '/login');
      expect(AppRouter.redirectFor(auth, '/me'), '/login');
      expect(AppRouter.redirectFor(auth, '/home'), isNull);
      expect(AppRouter.redirectFor(auth, '/wiki'), isNull);
      expect(AppRouter.redirectFor(auth, '/login'), isNull);
      expect(AppRouter.redirectFor(auth, '/codes'), isNull);
      expect(AppRouter.redirectFor(auth, '/home/codes'), isNull);
      // H1: guests can browse the wiki and Get the app.
      expect(AppRouter.redirectFor(auth, '/wiki'), isNull);
      expect(AppRouter.redirectFor(auth, '/downloads'), isNull);
      expect(AppRouter.redirectFor(auth, '/me/downloads'), isNull);
      // An old version may be the reason why signing in fails.
      expect(AppRouter.redirectFor(auth, '/me/updates'), isNull);
      expect(AppRouter.redirectFor(auth, '/me/settings'), '/login');
    });

    test('signed-in users on /login go to /home unless ?next is valid', () {
      auth.setUserForTesting(_user('user'));
      expect(AppRouter.redirectFor(auth, '/login'), '/home');
      expect(AppRouter.redirectFor(auth, '/login?next=%2Fcodes'), '/codes');
      expect(
        AppRouter.redirectFor(auth, '/login?next=https://evil.example'),
        '/home',
      );
      expect(
        AppRouter.redirectFor(auth, '/login?next=//evil.example'),
        '/home',
      );
    });
  });

  group('router deep links', () {
    // Screens in the shell need a desktop-sized surface; the default
    // 800x600 test viewport overflows the profile card layout.
    void useDesktopSurface(WidgetTester tester) {
      tester.view.physicalSize = const Size(1920, 1200);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
    }

    testWidgets('owner deep link survives the loading phase', (tester) async {
      useDesktopSurface(tester);
      auth.setUserForTesting(_user('owner'));
      auth.setLoadingForTesting(true);
      final router = AppRouter.createRouter();
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        router.dispose();
      });

      router.go('/owner');
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/me/owner',
        reason: 'legacy path redirects into the shell, no bounce while '
            'the role is loading',
      );

      auth.setLoadingForTesting(false);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/me/owner',
        reason: 'owner stays on /me/owner once loading finishes',
      );
    });

    testWidgets('regular user deep link redirects only after loading',
        (tester) async {
      useDesktopSurface(tester);
      auth.setUserForTesting(_user('user'));
      auth.setLoadingForTesting(true);
      final router = AppRouter.createRouter();
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        router.dispose();
      });

      router.go('/owner');
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/me/owner',
        reason: 'legacy path redirects into the shell while loading',
      );

      auth.setLoadingForTesting(false);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/me',
        reason: 'denied once the role is known',
      );
    });

    testWidgets('server admin deep link to admin route survives loading',
        (tester) async {
      useDesktopSurface(tester);
      auth.setUserForTesting(_user('server_admin'));
      auth.setLoadingForTesting(true);
      final router = AppRouter.createRouter();
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        router.dispose();
      });

      router.go('/guild-admin');
      await tester.pump();
      auth.setLoadingForTesting(false);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/me/guild-admin',
      );
    });

    testWidgets('legacy paths redirect into the five-destination shell',
        (tester) async {
      useDesktopSurface(tester);
      auth.setUserForTesting(_user('user'));
      final router = AppRouter.createRouter();
      await tester.pumpWidget(MaterialApp.router(routerConfig: router));
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        router.dispose();
      });

      Future<Uri> go(String location) async {
        router.go(location);
        await tester.pump();
        await tester.pump();
        return router.routerDelegate.currentConfiguration.uri;
      }

      expect((await go('/profile')).path, '/me/profile');
      expect((await go('/community-chat?dm=1&conversationId=c9')).path,
          '/chat');
      final Uri chatUri =
          await go('/community-chat?dm=1&conversationId=c9');
      expect(chatUri.queryParameters['dm'], '1');
      expect(chatUri.queryParameters['conversationId'], 'c9');
      final Uri messagesUri = await go('/messages');
      expect(messagesUri.path, '/chat');
      expect(messagesUri.queryParameters['dm'], '1');
      final Uri tournamentsUri = await go('/tournaments?eventId=e1');
      expect(tournamentsUri.path, '/events/tournaments');
      expect(tournamentsUri.queryParameters['eventId'], 'e1');
      expect((await go('/ai-chat')).path, '/chat/assistant');
      expect((await go('/settings')).path, '/me/settings');
      expect((await go('/wiki')).path, '/wiki');
      expect((await go('/home')).path, '/home');
    });
  });
}
