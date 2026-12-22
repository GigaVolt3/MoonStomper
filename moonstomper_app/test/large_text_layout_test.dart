import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_settings_tabs.dart';
import 'package:moonstomper_app/features/owner/owner_tab_widgets.dart';
import 'package:moonstomper_app/features/tournaments/tournament_header_widgets.dart';
import 'package:moonstomper_app/features/wiki/wiki_article_list.dart';
import 'package:moonstomper_app/features/wiki/wiki_block_editor_dialog.dart';
import 'package:moonstomper_app/models/tournament_model.dart';
import 'package:moonstomper_app/models/wiki_model.dart';
import 'package:moonstomper_app/widgets/app_snackbar.dart';

/// A small phone (320 wide) with the text size turned up to 1.6.
Future<void> pumpSmallPhone(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(320, 569);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    // Around the navigator, so dialogs get the large text too.
    builder: (BuildContext context, Widget? app) => MediaQuery(
      data: MediaQuery.of(context)
          .copyWith(textScaler: const TextScaler.linear(1.6)),
      child: app!,
    ),
    home: Scaffold(body: child),
  ));
  await tester.pump();
}

void main() {
  testWidgets('tournament switcher fits a small phone with large text',
      (WidgetTester tester) async {
    const TournamentModel cup = TournamentModel(
        eventId: 't1',
        title: 'Winter 3v3 Cup with a long name',
        status: 'published');
    const TournamentModel other =
        TournamentModel(eventId: 't2', title: 'Summer', status: 'completed');
    await pumpSmallPhone(
      tester,
      SingleChildScrollView(
        child: TournamentSwitcherBar(
          current: cup,
          availableTournaments: const <TournamentModel>[cup, other],
          canAdmin: true,
          onBackToList: () {},
          onSwitch: (_) {},
          onOpenOrganizerTools: () {},
          onRefresh: () {},
        ),
      ),
    );
    expect(tester.takeException(), isNull);
    expect(find.text('All tournaments'), findsOneWidget);
  });

  testWidgets('admin overview with contributed keys fits large text',
      (WidgetTester tester) async {
    await pumpSmallPhone(
      tester,
      OwnerInsightsTab(
        botStatus: const <String, dynamic>{},
        botAnalytics: const <String, dynamic>{},
        systemStats: const <String, dynamic>{},
        syncStatus: const <String, dynamic>{},
        ownerKeys: const <Map<String, dynamic>>[
          <String, dynamic>{'id': 'key-1', 'provider': 'groq', 'status': 'ok'},
        ],
        isBumpingCache: false,
        onRefresh: () async {},
        onBumpCache: () {},
        onKeyAction: (_, __) {},
      ),
    );
    await tester.scrollUntilVisible(find.text('Revoke'), 200,
        scrollable: find.byType(Scrollable).first);
    expect(tester.takeException(), isNull);
    expect(find.text('Restore'), findsOneWidget);
  });

  testWidgets('join requests fit large text and hide an empty note',
      (WidgetTester tester) async {
    await pumpSmallPhone(
      tester,
      GuildAdminJoiningRequestsTab(
        joiningPolicy: const <String, dynamic>{},
        isLoadingRequests: false,
        joinRequests: const <Map<String, dynamic>>[
          <String, dynamic>{
            'id': 1,
            'username': 'a-member-with-a-long-name',
            'status': 'pending',
            'reason': '',
            'inviteUrl': null,
            'created_at': '2026-12-01T00:00:00Z',
          },
        ],
        onUpdatePolicy: (_) {},
        onRefreshRequests: () {},
        onApproveRequest: (_) {},
        onRejectRequest: (_) {},
      ),
    );
    expect(tester.takeException(), isNull);
    expect(find.textContaining('Note:'), findsNothing);
  });

  testWidgets('a message with an Undo button goes away by itself',
      (WidgetTester tester) async {
    late BuildContext ctx;
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: Builder(builder: (BuildContext c) {
        ctx = c;
        return const SizedBox();
      })),
    ));
    showAppToast(ctx, 'Signup cancelled for GVG.',
        actionLabel: 'Undo',
        onAction: () {},
        duration: const Duration(seconds: 8));
    await tester.pump();
    expect(find.text('Undo'), findsOneWidget);
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
    expect(find.text('Undo'), findsNothing);
  });

  testWidgets('guide editor gives the guide the full width on a phone',
      (WidgetTester tester) async {
    await pumpSmallPhone(
      tester,
      Builder(
        builder: (BuildContext context) => TextButton(
          onPressed: () => showDialog<void>(
            context: context,
            builder: (_) => WikiBlockEditorDialog(
                categories: const <WikiCategoryModel>[], onSaved: () {}),
          ),
          child: const Text('Open'),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('Add block'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, 'Heading').last);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Block options'), findsWidgets);

    await tester.tap(find.text('Category, tags and summary'));
    await tester.pumpAndSettle();
    expect(find.text('Guide details'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();

    // With the keyboard open the title and the guide keep the room.
    tester.view.viewInsets = const FakeViewPadding(bottom: 260);
    await tester.pumpAndSettle();
    expect(find.text('Preview'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('server list for the bot owner fits large text',
      (WidgetTester tester) async {
    String? blocked;
    await pumpSmallPhone(
      tester,
      OwnerServersTab(
        servers: const <dynamic>[
          <String, dynamic>{
            'id': '123456789012345678',
            'name': 'Moonlit Guild',
            'approved': true,
          },
        ],
        onApprove: (_) {},
        onBlock: (String id) => blocked = id,
      ),
    );
    expect(tester.takeException(), isNull);
    // Wide enough that the name does not break inside its words.
    expect(tester.getSize(find.text('Moonlit Guild')).width, greaterThan(90));
    await tester.ensureVisible(find.text('Block'));
    await tester.tap(find.text('Block'));
    expect(blocked, '123456789012345678');
  });

  testWidgets('guide list fits large text with a long category name',
      (WidgetTester tester) async {
    final TextEditingController search = TextEditingController();
    addTearDown(search.dispose);
    await pumpSmallPhone(
      tester,
      WikiArticleList(
        pages: <WikiPageModel>[
          WikiPageModel.fromJson(<String, dynamic>{
            'title': 'Heirloom Gear Guide',
            'slug': 'heirloom',
            'category': 'Where Winds Meet Guide',
            'updated_at': 1783334936191,
          }),
        ],
        categories: const <WikiCategoryModel>[],
        selectedCategory: null,
        selectedPageSlug: null,
        searchController: search,
        isRemoteSearching: false,
        onSearchChanged: (_) {},
        onClearSearch: () {},
        onCategorySelected: (_) {},
        onAddCategory: () {},
        onOpenPage: (_) {},
        onAuthor: () {},
      ),
    );
    expect(find.text('Heirloom Gear Guide'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
