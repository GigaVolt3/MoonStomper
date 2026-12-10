import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';
import 'package:moonstomper_app/widgets/responsive_scaffold.dart';

const GuildModel _guild = GuildModel(
  id: 'guild-1',
  name: 'Guild One',
  channels: <ChannelModel>[
    ChannelModel(id: 'text-1', name: 'general', type: 'text'),
    ChannelModel(id: 'text-2', name: 'announcements', type: 'text'),
    ChannelModel(id: 'voice-1', name: 'Voice Lounge', type: 'voice'),
  ],
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    AuthController.instance.setUserForTesting(const UserModel(
      userId: 'chat-user',
      username: 'Chat User',
      avatar: '',
      role: 'user',
      managedGuilds: <String>[],
    ));
  });

  testWidgets('compact chat: single header, channel drawer sheet, no AppBar',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    GuildController.instance.setGuildsForTesting(
      const <GuildModel>[_guild],
      currentGuild: _guild,
      currentChannel: _guild.channels.first,
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const ResponsiveScaffold(
          currentRoute: '/community-chat',
          child: ChatScreen(),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    // Discord parity: chat owns the one pinned header; the scaffold AppBar
    // (and its duplicate "Discord Server" title) is gone in server mode.
    expect(find.byType(AppBar), findsNothing);
    expect(find.byIcon(Icons.menu), findsOneWidget);
    expect(find.text('general'), findsWidgets);
    expect(find.text('Guild One'), findsWidgets);

    // Tapping the channel header opens the channel drawer sheet instead of
    // a horizontally-scrolling strip of channel chips.
    await tester.tap(find.text('general').first);
    await tester.pumpAndSettle();

    expect(find.text('TEXT CHANNELS'), findsOneWidget);
    expect(find.text('VOICE CHANNELS'), findsOneWidget);
    expect(find.text('announcements'), findsWidgets);

    await tester.tap(find.text('Voice Lounge'));
    await tester.pumpAndSettle();

    // Sheet closes after selection; voice channel becomes current.
    expect(find.text('TEXT CHANNELS'), findsNothing);
    expect(GuildController.instance.currentChannel?.id, 'voice-1');
  });

  testWidgets('compact DM chat open: server rail hidden, back restores it',
      (tester) async {
    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async =>
          http.Response('{}', 200, headers: const <String, String>{
        'content-type': 'application/json',
      }),
    ));
    addTearDown(() => MessagesController.instance.clearActiveConversation());

    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    GuildController.instance.setGuildsForTesting(
      const <GuildModel>[_guild],
      currentGuild: _guild,
      currentChannel: _guild.channels.first,
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.darkTheme,
        home: const ResponsiveScaffold(
          currentRoute: '/community-chat',
          child: ChatScreen(initialDmMode: true),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    // DM list: rail present so servers stay switchable.
    expect(find.byIcon(Icons.explore), findsOneWidget);

    await MessagesController.instance.selectConversation('conv-1');
    await tester.pump(const Duration(milliseconds: 100));

    // Open DM conversation: rail hidden, pane gets full phone width.
    expect(find.byIcon(Icons.explore), findsNothing);

    MessagesController.instance.clearActiveConversation();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byIcon(Icons.explore), findsOneWidget);
  });
}
