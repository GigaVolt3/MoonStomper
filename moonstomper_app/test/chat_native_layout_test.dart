import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:moonstomper_app/core/api/api_client.dart';
import 'package:moonstomper_app/core/theme/app_theme.dart';
import 'package:moonstomper_app/features/chat/chat_message_widgets.dart';
import 'package:moonstomper_app/features/chat/chat_screen.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';
import 'package:moonstomper_app/models/guild_model.dart';
import 'package:moonstomper_app/models/user_model.dart';
import 'package:moonstomper_app/state/auth_controller.dart';
import 'package:moonstomper_app/state/guild_controller.dart';

const GuildModel _guild = GuildModel(
  id: 'guild-1',
  name: 'Guild One',
  channels: <ChannelModel>[
    ChannelModel(id: 'text-1', name: 'general', type: 'text'),
    ChannelModel(id: 'announcements', name: 'updates', type: 'announcement'),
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
    ApiClient.instance.useHttpClientForTesting(MockClient(
      (http.Request request) async =>
          http.Response('{}', 200, headers: const <String, String>{
        'content-type': 'application/json',
      }),
    ));
    GuildController.instance.setGuildsForTesting(
      const <GuildModel>[_guild],
      currentGuild: _guild,
      currentChannel: _guild.channels.first,
    );
  });

  testWidgets('desktop chat uses slim header, inline search and settings popup',
      (tester) async {
    tester.view.physicalSize = const Size(1400, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: const Scaffold(body: ChatScreen()),
    ));
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('# general'), findsOneWidget);
    expect(find.text('Discord mirror'), findsOneWidget);
    expect(find.text('TEXT CHANNELS'), findsOneWidget);
    expect(find.text('VOICE CHANNELS'), findsOneWidget);

    // Search lives in the header and toggles an inline field.
    expect(find.text('Search messages'), findsNothing);
    await tester.tap(find.byTooltip('Search messages'));
    await tester.pump();
    expect(find.byTooltip('Close search'), findsOneWidget);
    expect(find.text('Search messages'), findsOneWidget);

    await tester.tap(find.byTooltip('Close search'));
    await tester.pump();
    expect(find.text('# general'), findsOneWidget);

    // Gear opens the channel settings popup.
    await tester.tap(find.byTooltip('Channel settings'));
    await tester.pumpAndSettle();
    expect(find.text('Notify level'), findsNothing);
    expect(find.text('Translate to'), findsOneWidget);
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
  });

  testWidgets('message list shows subtle Load older messages button',
      (tester) async {
    int taps = 0;
    final TextEditingController msg = TextEditingController();
    final ScrollController scroll = ScrollController();
    addTearDown(() {
      msg.dispose();
      scroll.dispose();
    });
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.darkTheme,
      home: Scaffold(
        body: ChatTextStage(
          channel: _guild.channels.first,
          guild: _guild,
          currentUserId: 'me',
          username: 'me',
          isOwner: false,
          isLoading: false,
          isSending: false,
          messages: <ChatMessageModel>[
            ChatMessageModel(
              id: '1',
              channelId: 'text-1',
              content: 'hello',
              authorName: 'Alice',
              authorId: 'a1',
              timestamp: DateTime(2026, 1, 1),
            ),
          ],
          translations: const <String, String>{},
          translatingIds: const <String>{},
          highlightedMessageId: null,
          replyingTo: null,
          translateTo: 'en',
          translateOut: '',
          autoTranslate: false,
          translateLangs: const <String, String>{'en': 'English'},
          scrollController: scroll,
          msgController: msg,
          onRefresh: () {},
          onDeleteMessage: (_) {},
          onReplyMessage: (_) {},
          onCancelReply: () {},
          onTranslateMessage: (_) async {},
          onEditMessage: (_) async {},
          onJumpToMessage: (_) {},
          onSendMessage: () {},
          onShowMentionPicker: () {},
          onTranslateToChanged: (_) {},
          onTranslateOutChanged: (_) {},
          onAutoTranslateChanged: (_) {},
          showLoadOlder: true,
          onLoadOlder: () => taps++,
        ),
      ),
    ));
    await tester.pump();
    expect(find.text('Load older messages'), findsOneWidget);
    await tester.tap(find.text('Load older messages'));
    expect(taps, 1);
  });
}
