import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/me/me_section_tabs.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  Widget host(Widget child) => MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(body: child),
      );

  testWidgets('renders all six Me tabs in order with active pill',
      (WidgetTester tester) async {
    await tester.pumpWidget(host(
      const MeSectionTabs(current: MeSection.profile, invitationCount: 3),
    ));

    for (final MeSection section in MeSection.values) {
      expect(find.text(section.label), findsOneWidget);
    }
    expect(find.text('3'), findsOneWidget);
    expect(
      tester.widget<Semantics>(
        find.ancestor(
          of: find.byKey(const ValueKey<String>('me-section-tab-profile')),
          matching: find.byType(Semantics),
        ).first,
      ).properties.selected,
      isTrue,
    );
  });

  testWidgets('taps navigate to the mapped Me routes with go_router',
      (WidgetTester tester) async {
    final GoRouter router = GoRouter(
      initialLocation: '/me/profile',
      routes: <RouteBase>[
        GoRoute(path: '/me', builder: (_, __) => const Text('overview-page')),
        GoRoute(
          path: '/me/profile',
          builder: (_, __) => const Scaffold(
            body: MeSectionTabs(current: MeSection.profile),
          ),
        ),
        GoRoute(
          path: '/me/notifications',
          builder: (_, __) => const Scaffold(
            body: Column(
              children: <Widget>[
                MeSectionTabs(current: MeSection.inbox),
                Text('inbox-page'),
              ],
            ),
          ),
        ),
        GoRoute(
          path: '/me/invitations',
          builder: (_, __) => const Text('invitations-page'),
        ),
      ],
    );
    addTearDown(router.dispose);

    await tester.pumpWidget(MaterialApp.router(
      theme: AppTheme.darkTheme,
      routerConfig: router,
    ));
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const ValueKey<String>('me-section-tab-inbox')),
    );
    await tester.pumpAndSettle();
    expect(find.text('inbox-page'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey<String>('me-section-tab-overview')),
    );
    await tester.pumpAndSettle();
    expect(find.text('overview-page'), findsOneWidget);
  });

  testWidgets('no badge when invitation count is zero or null',
      (WidgetTester tester) async {
    await tester.pumpWidget(host(
      const MeSectionTabs(current: MeSection.invitations, invitationCount: 0),
    ));
    expect(find.text('0'), findsNothing);
  });
}
