import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/theme/app_colors.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_nav.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_overview_tabs.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_sections.dart';

void main() {
  testWidgets('Manage nav renders a horizontal pill row with section pills',
      (WidgetTester tester) async {
    int selected = 0;
    bool wikiOpened = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(
          body: StatefulBuilder(
            builder: (BuildContext context, StateSetter setState) {
              return GuildAdminSectionNav(
                tabs: const <GuildAdminPillTab>[
                  GuildAdminPillTab(
                      id: 'overview',
                      text: 'Overview',
                      icon: Icons.dashboard),
                  GuildAdminPillTab(
                      id: 'members', text: 'Members', icon: Icons.group),
                  GuildAdminPillTab(
                      id: 'events', text: 'Events', icon: Icons.event),
                ],
                selectedIndex: selected,
                onSelected: (int index) => setState(() => selected = index),
                onWikiModeration: () => wikiOpened = true,
              );
            },
          ),
        ),
      ),
    );

    final SingleChildScrollView scroll = tester.widget<SingleChildScrollView>(
      find.byType(SingleChildScrollView),
    );
    expect(scroll.scrollDirection, Axis.horizontal);
    expect(find.text('Overview'), findsOneWidget);
    expect(find.text('Members'), findsOneWidget);
    expect(find.text('Wiki moderation'), findsOneWidget);

    final Material selectedPill = tester.widget<Material>(
      find.descendant(
        of: find.byKey(const ValueKey<String>('manage-pill-overview')),
        matching: find.byType(Material),
      ),
    );
    expect(selectedPill.color, AppColors.goldGlow);
    final StadiumBorder shape = selectedPill.shape! as StadiumBorder;
    expect(shape.side.color, AppColors.gold);

    await tester.tap(find.text('Members'));
    await tester.pump();
    expect(selected, 1);

    await tester.tap(find.text('Wiki moderation'));
    await tester.pump();
    expect(wikiOpened, isTrue);
  });

  testWidgets('Manage Events tab shows Create event and Create tournament',
      (WidgetTester tester) async {
    int createEvent = 0;
    int createTournament = 0;
    int openManagement = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(
          body: GuildAdminEventsTab(
            onCreateEvent: () => createEvent++,
            onCreateTournament: () => createTournament++,
            onOpenEventManagement: () => openManagement++,
          ),
        ),
      ),
    );

    expect(find.text('Create event'), findsOneWidget);
    expect(find.text('Create tournament'), findsOneWidget);
    expect(find.byIcon(Icons.emoji_events), findsOneWidget);

    final Offset eventCenter = tester.getCenter(find.text('Create event'));
    final Offset tournamentCenter =
        tester.getCenter(find.text('Create tournament'));
    expect(eventCenter.dy, closeTo(tournamentCenter.dy, 1.0));
    expect(eventCenter.dx, lessThan(tournamentCenter.dx));

    await tester.tap(find.text('Create event'));
    await tester.pump();
    expect(createEvent, 1);

    await tester.tap(find.text('Create tournament'));
    await tester.pump();
    expect(createTournament, 1);

    await tester.tap(find.text('Open event management'));
    await tester.pump();
    expect(openManagement, 1);
  });

  testWidgets('Manage overview home grid is responsive and selects sections',
      (WidgetTester tester) async {
    final List<int> selected = <int>[];
    tester.view.devicePixelRatio = 1.0;
    tester.view.physicalSize = const Size(500, 900);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: Scaffold(
          body: GuildAdminOverviewTab(
            memberCount: 12,
            awayMembersCount: 3,
            onSelectSection: selected.add,
          ),
        ),
      ),
    );
    await tester.pump();

    // Stats remain visible above the grid.
    expect(find.text('Total Members'), findsOneWidget);
    expect(find.text('Bot connection'), findsOneWidget);
    expect(find.text('Online'), findsOneWidget);
    expect(find.text('Guild Configuration Status'), findsNothing);

    final Finder membersCard =
        find.byKey(const ValueKey<String>('manage-home-card-members'));
    final Finder eventsCard =
        find.byKey(const ValueKey<String>('manage-home-card-events'));
    final Finder rewardsCard =
        find.byKey(const ValueKey<String>('manage-home-card-rewards'));
    final Finder codesCard =
        find.byKey(const ValueKey<String>('manage-home-card-codes'));
    expect(membersCard, findsOneWidget);
    expect(eventsCard, findsOneWidget);
    expect(rewardsCard, findsOneWidget);
    expect(codesCard, findsOneWidget);

    // <600: single column.
    expect(tester.getTopLeft(membersCard).dx,
        closeTo(tester.getTopLeft(eventsCard).dx, 1.0));
    expect(tester.getTopLeft(eventsCard).dy,
        greaterThan(tester.getTopLeft(membersCard).dy));

    // 600-1023: two columns.
    tester.view.physicalSize = const Size(800, 900);
    await tester.pump();
    expect(tester.getTopLeft(membersCard).dy,
        closeTo(tester.getTopLeft(eventsCard).dy, 1.0));
    expect(tester.getTopLeft(eventsCard).dx,
        greaterThan(tester.getTopLeft(membersCard).dx));
    expect(tester.getTopLeft(codesCard).dy,
        greaterThan(tester.getTopLeft(membersCard).dy));

    // >=1024: three columns.
    tester.view.physicalSize = const Size(1200, 900);
    await tester.pump();
    expect(tester.getTopLeft(eventsCard).dy,
        closeTo(tester.getTopLeft(membersCard).dy, 1.0));
    expect(tester.getTopLeft(rewardsCard).dy,
        closeTo(tester.getTopLeft(membersCard).dy, 1.0));
    expect(tester.getTopLeft(rewardsCard).dx,
        greaterThan(tester.getTopLeft(eventsCard).dx));
    expect(tester.getTopLeft(codesCard).dy,
        greaterThan(tester.getTopLeft(membersCard).dy));

    await tester.tap(membersCard);
    await tester.pump();
    expect(selected, <int>[1]);
  });
}
