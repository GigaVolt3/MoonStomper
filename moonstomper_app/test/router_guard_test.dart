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
      expect(AppRouter.redirectFor(auth, '/owner'), '/profile');
      expect(AppRouter.redirectFor(auth, '/owner-tools'), '/profile');
    });

    test('regular user deep links to owner/admin routes go to /profile', () {
      auth.setUserForTesting(_user('user'));
      expect(AppRouter.redirectFor(auth, '/owner'), '/profile');
      expect(AppRouter.redirectFor(auth, '/owner-tools'), '/profile');
      expect(AppRouter.redirectFor(auth, '/guild-admin'), '/profile');
      expect(AppRouter.redirectFor(auth, '/wiki-admin'), '/profile');
      expect(AppRouter.redirectFor(auth, '/event-admin'), '/profile');
      expect(AppRouter.redirectFor(auth, '/profile'), isNull);
      expect(AppRouter.redirectFor(auth, '/events'), isNull);
    });

    test('unauthenticated users go to /login except on public routes', () {
      expect(AppRouter.redirectFor(auth, '/owner'), '/login');
      expect(AppRouter.redirectFor(auth, '/profile'), '/login');
      expect(AppRouter.redirectFor(auth, '/login'), isNull);
      expect(AppRouter.redirectFor(auth, '/codes'), isNull);
    });

    test('signed-in users on /login go to /community-chat unless ?next is valid',
        () {
      auth.setUserForTesting(_user('user'));
      expect(AppRouter.redirectFor(auth, '/login'), '/community-chat');
      expect(AppRouter.redirectFor(auth, '/login?next=%2Fcodes'), '/codes');
      expect(
        AppRouter.redirectFor(auth, '/login?next=https://evil.example'),
        '/community-chat',
      );
      expect(
        AppRouter.redirectFor(auth, '/login?next=//evil.example'),
        '/community-chat',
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
        '/owner',
        reason: 'must not bounce while the role is loading',
      );

      auth.setLoadingForTesting(false);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/owner',
        reason: 'owner stays on /owner once loading finishes',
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
        '/owner',
        reason: 'no redirect while the role is still loading',
      );

      auth.setLoadingForTesting(false);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '/profile',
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
        '/guild-admin',
      );
    });
  });
}
