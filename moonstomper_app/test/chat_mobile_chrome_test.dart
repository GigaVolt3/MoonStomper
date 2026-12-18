import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/features/messages/messages_controller.dart';
import 'package:moonstomper_app/features/messages/messages_screen.dart';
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

  testWidgets('compact chat: channel list first, tap opens conversation, back returns',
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
    expect(find.text('Guild One'), findsWidgets);

    // Compact starts on the channel list pane beside the server rail.
    expect(find.text('TEXT CHANNELS'), findsOneWidget);
    expect(find.text('VOICE CHANNELS'), findsOneWidget);
    expect(find.text('announcements'), findsWidgets);
    expect(find.byTooltip('Back'), findsNothing);

    // Tapping a channel opens the full-width conversation with a back arrow.
    await tester.tap(find.text('general').first);
    await tester.pumpAndSettle();
    expect(find.text('# general'), findsOneWidget);
    expect(find.byTooltip('Back'), findsOneWidget);
    expect(find.text('TEXT CHANNELS'), findsNothing);

    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    expect(find.text('TEXT CHANNELS'), findsOneWidget);

    // Tapping a voice channel selects it and opens the voice stage.
    await tester.tap(find.text('Voice Lounge'));
    await tester.pumpAndSettle();
    expect(GuildController.instance.currentChannel?.id, 'voice-1');
    expect(find.byTooltip('Back'), findsOneWidget);
  });

  testWidgets('compact DM deep link opens the Messages segment',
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

    // C5: DMs are a Chat segment, not a mode that hides navigation.
    expect(find.byType(MessagesScreen), findsOneWidget);
    expect(find.text('Servers'), findsOneWidget);
    expect(find.text('Messages'), findsWidgets);
    expect(find.text('Assistant'), findsOneWidget);
    // Navigation stays visible while chatting.
    expect(find.byType(NavigationBar), findsOneWidget);
  });
}
