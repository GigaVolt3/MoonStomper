import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_message_widgets.dart';
import 'package:moonstomper_app/features/events/events_section_tabs.dart';
import 'package:moonstomper_app/features/guild_admin/guild_admin_nav.dart';
import 'package:moonstomper_app/features/me/me_section_tabs.dart';
import 'package:moonstomper_app/features/tournaments/tournament_screen.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';

Widget _wrap(Widget child) => MaterialApp(
      theme: AppTheme.darkTheme,
      home: Scaffold(body: child),
    );

ChatTextStage _stage({
  ChannelModel? channel,
  required TextEditingController msgController,
  required ScrollController scrollController,
}) {
  return ChatTextStage(
    channel: channel,
    guild: channel == null
        ? null
        : const GuildModel(id: 'g1', name: 'Guild One'),
    currentUserId: 'u1',
    username: 'Tester',
    isOwner: false,
    isLoading: false,
    isSending: false,
    messages: const [],
    translations: const {},
    translatingIds: const {},
    highlightedMessageId: null,
    replyingTo: null,
    translateTo: '',
    translateOut: '',
    autoTranslate: false,
    translateLangs: const {},
    scrollController: scrollController,
    msgController: msgController,
    onRefresh: () {},
    onDeleteMessage: (_) {},
    onReplyMessage: (_) {},
    onCancelReply: () {},
    onTranslateMessage: (_) {},
    onEditMessage: (_) {},
    onJumpToMessage: (_) {},
    onSendMessage: () {},
    onShowMentionPicker: () {},
    onTranslateToChanged: (_) {},
    onTranslateOutChanged: (_) {},
    onAutoTranslateChanged: (_) {},
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('A. Chat no-channel and channel empty states', () {
    testWidgets('no channel shows neutral header and body', (tester) async {
      final TextEditingController msg = TextEditingController();
      final ScrollController scroll = ScrollController();
      addTearDown(msg.dispose);
      addTearDown(scroll.dispose);
      await tester.pumpWidget(_wrap(_stage(
        msgController: msg,
        scrollController: scroll,
      )));

      expect(find.text('Select a channel'), findsWidgets);
      expect(find.textContaining('select-a-channel'), findsNothing);
      expect(find.textContaining('# '), findsNothing);
      expect(find.text('Pick a channel to start chatting'), findsOneWidget);
      expect(find.textContaining('Welcome to #'), findsNothing);
      expect(find.textContaining('#general'), findsNothing);
    });

    testWidgets('selected channel uses its real name', (tester) async {
      final TextEditingController msg = TextEditingController();
      final ScrollController scroll = ScrollController();
      addTearDown(msg.dispose);
      addTearDown(scroll.dispose);
      await tester.pumpWidget(_wrap(_stage(
        channel: const ChannelModel(id: 'c2', name: 'lounge', type: 'text'),
        msgController: msg,
        scrollController: scroll,
      )));

      expect(find.text('# lounge'), findsOneWidget);
      expect(find.text('Welcome to #lounge.'), findsOneWidget);
      expect(
        find.text('This is the start of the #lounge channel.'),
        findsOneWidget,
      );
      expect(find.textContaining('#general'), findsNothing);
    });
  });

  group('C. Tournaments top bar alignment', () {
    setUp(() {
      AuthController.instance.setUserForTesting(const UserModel(
        userId: 'admin-1',
        username: 'Admin',
        avatar: '',
        role: 'server_admin',
        managedGuilds: <String>['g1'],
      ));
      ApiClient.instance.useHttpClientForTesting(MockClient(
        (http.Request request) async => http.Response(
          '[]',
          200,
          headers: const <String, String>{
            'content-type': 'application/json',
          },
        ),
      ));
    });

    testWidgets('wide: pills left aligned and create button right in same row',
        (tester) async {
      tester.view.physicalSize = const Size(1200, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: TournamentScreen()),
      ));
      await tester.pumpAndSettle();

      final Finder eventsPill =
          find.byKey(const ValueKey<String>('events-section-tab-events'));
      final Finder tournamentsPill = find
          .byKey(const ValueKey<String>('events-section-tab-tournaments'));
      expect(eventsPill, findsOneWidget);
      expect(tournamentsPill, findsOneWidget);
      expect(find.text('+ Create tournament'), findsOneWidget);

      expect(tester.getTopLeft(eventsPill).dx, closeTo(24, 0.5));
      expect(
        tester.getTopLeft(tournamentsPill).dx,
        greaterThan(tester.getTopLeft(eventsPill).dx),
      );
      expect(
        tester.getCenter(tournamentsPill).dy,
        closeTo(
            tester.getCenter(find.text('+ Create tournament')).dy, 1.0),
      );
      expect(
        tester.getTopRight(find.widgetWithText(FilledButton, '+ Create tournament')).dx,
        closeTo(1176, 1.0),
      );
    });

    testWidgets('narrow: pills row then button right aligned below',
        (tester) async {
      tester.view.physicalSize = const Size(400, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: TournamentScreen()),
      ));
      await tester.pumpAndSettle();

      final Finder eventsPill =
          find.byKey(const ValueKey<String>('events-section-tab-events'));
      final Finder button =
          find.widgetWithText(FilledButton, '+ Create tournament');
      expect(eventsPill, findsOneWidget);
      expect(button, findsOneWidget);
      expect(tester.getTopLeft(eventsPill).dx, lessThanOrEqualTo(24));
      expect(tester.getTopRight(button).dx, closeTo(376, 1.0));
      expect(
        tester.getTopLeft(button).dy,
        greaterThan(tester.getBottomLeft(eventsPill).dy),
      );
    });
  });

  group('D. Active pill is visible on narrow 400px widths', () {
    Future<void> assertVisible(
      WidgetTester tester,
      Finder finder, {
      double width = 400,
    }) async {
      final Rect rect = tester.getRect(finder);
      expect(rect.left, greaterThanOrEqualTo(0));
      expect(rect.right, lessThanOrEqualTo(width));
    }

    testWidgets('MeSectionTabs scrolls active pill into view', (tester) async {
      tester.view.physicalSize = const Size(400, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(_wrap(
        const MeSectionTabs(current: MeSection.overview),
      ));
      await tester.pumpAndSettle();
      await assertVisible(
        tester,
        find.byKey(const ValueKey<String>('me-section-tab-overview')),
      );

      await tester.pumpWidget(_wrap(
        const MeSectionTabs(current: MeSection.settings),
      ));
      await tester.pumpAndSettle();
      await assertVisible(
        tester,
        find.byKey(const ValueKey<String>('me-section-tab-settings')),
      );
    });

    testWidgets('EventsSectionTabs scrolls active pill into view',
        (tester) async {
      tester.view.physicalSize = const Size(400, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(_wrap(
        const EventsSectionTabs(activeSegment: 'guild-rewards'),
      ));
      await tester.pumpAndSettle();
      await assertVisible(
        tester,
        find.byKey(
            const ValueKey<String>('events-section-tab-guild-rewards')),
      );
    });

    testWidgets('GuildAdminSectionNav scrolls active pill into view',
        (tester) async {
      tester.view.physicalSize = const Size(400, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      const List<GuildAdminPillTab> tabs = <GuildAdminPillTab>[
        GuildAdminPillTab(
            id: 'overview', text: 'Overview', icon: Icons.dashboard),
        GuildAdminPillTab(id: 'members', text: 'Members', icon: Icons.group),
        GuildAdminPillTab(id: 'events', text: 'Events', icon: Icons.event),
        GuildAdminPillTab(id: 'modules', text: 'Modules', icon: Icons.extension),
        GuildAdminPillTab(id: 'roles', text: 'Roles', icon: Icons.badge),
        GuildAdminPillTab(id: 'settings', text: 'Settings', icon: Icons.settings),
      ];

      await tester.pumpWidget(_wrap(
        GuildAdminSectionNav(
          tabs: tabs,
          selectedIndex: 0,
          onSelected: (_) {},
          onWikiModeration: () {},
        ),
      ));
      await tester.pumpAndSettle();

      await tester.pumpWidget(_wrap(
        GuildAdminSectionNav(
          tabs: tabs,
          selectedIndex: tabs.length - 1,
          onSelected: (_) {},
          onWikiModeration: () {},
        ),
      ));
      await tester.pumpAndSettle();
      await assertVisible(
        tester,
        find.byKey(const ValueKey<String>('manage-pill-settings')),
      );
    });
  });
}
